import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, stubMediaPlayback } from '../shell/harness';

const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

describe('label save: confirmation and keyboard focus', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('shows "Label saved" and returns focus to Save after a browser drops it while the button is disabled', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: 'user-head' });
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /^Formation for play 5: i_form, Inferred, confident/ }));
    const panel = await screen.findByRole('complementary', { name: /Formation · play 5/ });
    const original = api.labels.correct.bind(api.labels);
    // A disabled focused button loses focus in real browsers; jsdom does not model that, so do it here.
    vi.spyOn(api.labels, 'correct').mockImplementation(async (...args) => {
      (document.activeElement as HTMLElement | null)?.blur();
      return original(...args);
    });
    const save = within(panel).getByRole('button', { name: /Save label/ });
    await user.click(save);
    expect(await within(panel).findByText(/Label saved/)).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: /Save label/ })).toHaveFocus();
  });
});
