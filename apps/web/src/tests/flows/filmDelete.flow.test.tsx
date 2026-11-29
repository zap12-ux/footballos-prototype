import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { ApiError } from '../../api';
import { renderApp, stubMediaPlayback } from '../shell/harness';

const ASSET = '/app/film/asset-westmoor-1?game=game-w10';
const FILE = 'asset-westmoor-1';

describe('flow: delete a film (HC-06)', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  const open = async (who: string) => {
    const utils = renderApp(ASSET, { signedInAs: who });
    await screen.findByRole('heading', { level: 3, name: /^Labels \(/ });
    return utils;
  };

  it('only the head coach sees Delete this film', async () => {
    const first = await open('user-head');
    expect(screen.getByRole('button', { name: 'Delete this film' })).toBeInTheDocument();
    first.unmount();
    for (const who of ['user-oc', 'user-ol', 'user-analyst']) {
      const u = await open(who);
      expect(screen.queryByRole('button', { name: 'Delete this film' })).not.toBeInTheDocument();
      u.unmount();
    }
  });

  it('asks for a second step with the real consequences, and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    const { api } = await open('user-head');
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    const box = screen.getByTestId('delete-confirm');
    expect(box).toHaveTextContent(/permanently deletes the video file/);
    expect(box).toHaveTextContent(/stays in the film list marked Deleted/);
    expect(box).toHaveTextContent('This is recorded in the audit log.');
    await user.click(within(box).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('delete-confirm')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete this film' })).toBeInTheDocument();
    expect((await api.media.asset(FILE)).status).not.toBe('deleted');
  });

  it('confirming deletes, returns to the film list with a status notice and focus on the heading', async () => {
    const user = userEvent.setup();
    const { api, router } = await open('user-head');
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    await user.click(screen.getByRole('button', { name: /^Confirm delete/ }));
    await screen.findByRole('heading', { level: 1, name: 'Our Team Film' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Our Team Film' })).toHaveFocus());
    expect(router.state.location.pathname).toBe('/app/film');
    expect(screen.getByTestId('delete-notice')).toHaveTextContent(/^Deleted .+\. Recorded in the audit log\.$/);
    const after = await api.media.asset(FILE).catch(() => null); // the fake answers not found; the real API returns status deleted
    expect(after === null || after.status === 'deleted').toBe(true);
  });

  it('a 403 says only the head coach can delete and stays on the film', async () => {
    const user = userEvent.setup();
    const { api } = await open('user-head');
    api.media.deleteAsset = async () => {
      throw new ApiError('forbidden', 'Only the head coach deletes film', 403);
    };
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    await user.click(screen.getByRole('button', { name: /^Confirm delete/ }));
    expect(await screen.findByText('Only the head coach can delete.')).toBeInTheDocument();
    expect(screen.queryByTestId('delete-notice')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Confirm delete/ })).toBeEnabled();
  });

  it('a network error offers Try again, which deletes once the server is back', async () => {
    const user = userEvent.setup();
    const { api } = await open('user-head');
    const real = api.media.deleteAsset;
    api.media.deleteAsset = async () => {
      throw new ApiError('internal', 'The server could not be reached. Check your connection and try again.', 0);
    };
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    await user.click(screen.getByRole('button', { name: /^Confirm delete/ }));
    expect(await screen.findByText(/server could not be reached/)).toBeInTheDocument();
    api.media.deleteAsset = real;
    await user.click(screen.getByRole('button', { name: /^Try again/ }));
    await screen.findByTestId('delete-notice');
  });

  it('has no axe violations (colour contrast off) with the confirm step open', async () => {
    const user = userEvent.setup();
    const { container } = await open('user-head');
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });

  it('keyboard focus moves to Cancel when the confirm step opens and back to Delete this film when it is cancelled', async () => {
    const user = userEvent.setup();
    await open('user-head');
    await user.click(screen.getByRole('button', { name: 'Delete this film' }));
    const confirm = await screen.findByTestId('delete-confirm');
    await waitFor(() => expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete this film' })).toHaveFocus());
  });
});
