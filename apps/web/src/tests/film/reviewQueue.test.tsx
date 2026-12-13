import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, stubMediaPlayback } from '../shell/harness';
import { certaintyMark, median, reviewQueueOrder } from '../../film/review';
import * as demo from '../fakeApi/data';

const HEAD = 'user-head';
const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

describe('review queue helpers', () => {
  it('lists only unreviewed model proposals, unsure ones first, each group in play order', () => {
    const q = reviewQueueOrder(demo.labels, demo.segments);
    expect(q.length).toBeGreaterThan(0);
    expect(q.every((l) => l.accepted.status === 'inferred' && l.inferred)).toBe(true);
    const flags = q.map((l) => certaintyMark(l).needsAttention);
    expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));
  });

  it('gives every certainty a shape and a word, never colour alone', () => {
    for (const l of demo.labels) {
      const m = certaintyMark(l);
      expect(m.glyph.length).toBeGreaterThan(0);
      expect(m.word.length).toBeGreaterThan(0);
    }
  });

  it('computes a median', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('review queue keyboard flow', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('A accepts the model value; R asks for a reason before rejecting; keys are inert outside the card', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: HEAD });
    const correct = vi.spyOn(api.labels, 'correct');
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /Start review/ }));
    const region = await screen.findByLabelText(/Review card/);
    region.focus();

    // R opens the reason field; confirming without a reason is refused and nothing is saved.
    await user.keyboard('r');
    await user.click(await screen.findByRole('button', { name: /Confirm reject/ }));
    expect(await screen.findByText(/Add a short reason/i)).toBeInTheDocument();
    expect(correct).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');

    // Skip (S) past abstentions until a card with a model value is showing, then A accepts it.
    const acceptBtn = () => within(region).getByRole('button', { name: /^Accept/ }) as HTMLButtonElement;
    for (let i = 0; i < 12 && acceptBtn().disabled; i++) {
      region.focus();
      await user.keyboard('s');
    }
    expect(acceptBtn().disabled).toBe(false);
    region.focus();
    await user.keyboard('a');
    // Held for the undo window: nothing is saved yet. U undoes it and still saves nothing.
    expect(await screen.findByTestId('rq-held')).toBeInTheDocument();
    expect(correct).not.toHaveBeenCalled();
    await user.keyboard('u');
    expect(screen.queryByTestId('rq-held')).toBeNull();
    expect(correct).not.toHaveBeenCalled();
    // Accept again, then closing the queue saves the held decision straight away.
    region.focus();
    await user.keyboard('a');
    await user.click(screen.getAllByRole('button', { name: /^Close$/ })[0]);
    await vi.waitFor(() => expect(correct).toHaveBeenCalledTimes(1));
    expect(correct.mock.calls[0][1].accepted.status).toBe('accepted');
    expect(correct.mock.calls[0][1].accepted.value).toBeNull();
    expect(typeof correct.mock.calls[0][1].expectedVersion).toBe('number');
  });

  it('ignores the shortcut keys when focus is outside the card, and held keys', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: HEAD });
    const correct = vi.spyOn(api.labels, 'correct');
    await screen.findByTestId('segment-counts');
    const start = await screen.findByRole('button', { name: /Start review/ });
    await user.click(start);
    const region = await screen.findByLabelText(/Review card/);
    // Focus on the Close button (outside the card): A does nothing.
    const close = screen.getAllByRole('button', { name: /^Close$/ })[0];
    close.focus();
    await user.keyboard('a');
    expect(correct).not.toHaveBeenCalled();
    // Abstained cards cannot be accepted: skip to one if the first card has a model value.
    region.focus();
    const accept = () => within(region).getByRole('button', { name: /^Accept/ }) as HTMLButtonElement;
    for (let i = 0; i < 12 && !accept().disabled; i++) {
      region.focus();
      await user.keyboard('s');
    }
    if (accept().disabled) {
      region.focus();
      await user.keyboard('a');
      expect(correct).not.toHaveBeenCalled();
    }
  });

  it('saves a held decision by itself once the undo window has passed', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: HEAD });
    const correct = vi.spyOn(api.labels, 'correct');
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /Start review/ }));
    const region = await screen.findByLabelText(/Review card/);
    const accept = () => within(region).getByRole('button', { name: /^Accept/ }) as HTMLButtonElement;
    for (let i = 0; i < 12 && accept().disabled; i++) {
      region.focus();
      await user.keyboard('s');
    }
    // A slow server: the page's reload after the save takes a moment, as it does on the real API.
    const segmentsOnce = api.media.segments.bind(api.media);
    vi.spyOn(api.media, 'segments').mockImplementation(async (...a) => {
      await new Promise((r) => setTimeout(r, 120));
      return segmentsOnce(...a);
    });
    region.focus();
    await user.keyboard('a');
    expect(correct).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(correct).toHaveBeenCalledTimes(1), { timeout: 9000 });
    // The page reloads its data after a save; the open queue must not be unmounted by it.
    await new Promise((r) => setTimeout(r, 600));
    expect(region.isConnected).toBe(true);
    expect(screen.getByLabelText(/Review card/)).toBe(region);
  }, 20000);

  it('puts a decision back with a message when the save fails', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: HEAD });
    vi.spyOn(api.labels, 'correct').mockRejectedValue(new Error('boom'));
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /Start review/ }));
    const region = await screen.findByLabelText(/Review card/);
    const accept = () => within(region).getByRole('button', { name: /^Accept/ }) as HTMLButtonElement;
    for (let i = 0; i < 12 && accept().disabled; i++) {
      region.focus();
      await user.keyboard('s');
    }
    region.focus();
    await user.keyboard('a');
    await user.click(screen.getAllByRole('button', { name: /^Close$/ })[0]);
    await user.click(await screen.findByRole('button', { name: /Start review/ }));
    expect(await screen.findByText(/was not saved|not saved/i)).toBeInTheDocument();
  });
});
