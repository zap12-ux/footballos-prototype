import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp, stubMediaPlayback } from '../shell/harness';

const HEAD = 'user-head';
const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

describe('label correction: the reason is required exactly when a value is overridden', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  async function openFormationPanel(user: ReturnType<typeof userEvent.setup>) {
    const view = renderApp(ASSET, { signedInAs: HEAD });
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /^Formation for play 5: i_form, Inferred, confident/ }));
    const panel = await screen.findByRole('complementary', { name: /Formation · play 5/ });
    return { ...view, panel };
  }

  it('changing the model value makes the Reason field required and says so before Save is pressed', async () => {
    const user = userEvent.setup();
    const { api, panel } = await openFormationPanel(user);
    const correct = vi.spyOn(api.labels, 'correct');
    // Accepting the model's value needs no reason.
    expect(within(panel).getByLabelText(/^Reason \(kept in the revision history\)$/)).not.toBeRequired();
    await user.click(within(panel).getByRole('radio', { name: /Correct to/ }));
    const reason = within(panel).getByLabelText(/^Reason \(required when you change or reject a value/);
    expect(reason).toBeRequired();
    const value = within(panel).getByLabelText(/^Value$/);
    await user.clear(value);
    await user.type(value, 'ace');
    await user.click(within(panel).getByRole('button', { name: /Save label/ }));
    expect(correct).not.toHaveBeenCalled();
    // Rejecting overrides too.
    await user.click(within(panel).getByRole('radio', { name: /Reject/ }));
    expect(within(panel).getByLabelText(/^Reason \(required/)).toBeRequired();
  });

  it('a save that gets past the browser check still stops, focuses the Reason field and marks it invalid', async () => {
    const user = userEvent.setup();
    const { api, panel } = await openFormationPanel(user);
    const correct = vi.spyOn(api.labels, 'correct');
    await user.click(within(panel).getByRole('radio', { name: /Correct to/ }));
    const value = within(panel).getByLabelText(/^Value$/);
    await user.clear(value);
    await user.type(value, 'ace');
    // fireEvent.submit skips the browser's own required-field check, the way a browser that does not enforce it would.
    fireEvent.submit(panel.querySelector('form')!);
    expect(await within(panel).findByText(/Add a short reason, for example what you saw on the film\./)).toBeInTheDocument();
    const reason = within(panel).getByLabelText(/^Reason \(required/);
    expect(reason).toHaveFocus();
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    expect(correct).not.toHaveBeenCalled();
    await user.type(reason, 'Single back');
    expect(reason).not.toHaveAttribute('aria-invalid');
  });

  it('entering a value where the model produced nothing needs no reason', async () => {
    const user = userEvent.setup();
    renderApp(ASSET, { signedInAs: HEAD });
    await screen.findByTestId('segment-counts');
    await user.click(await screen.findByRole('button', { name: /^Unit for play 20/ }));
    const panel = await screen.findByRole('complementary', { name: /Unit · play 20/ });
    expect(within(panel).getByLabelText(/^Reason \(kept in the revision history\)$/)).not.toBeRequired();
  });
});
