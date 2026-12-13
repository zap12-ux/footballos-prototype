import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import axe from 'axe-core';
import { ApiProvider } from '../../api/hooks';
import { AuthProvider } from '../../auth/AuthContext';
import { createTestRouter } from '../../app/router';
import { createFakeApi } from '../fakeApi';
import { workspaceStore } from '../../workspace/store';
import { draftStore } from '../../workspace/drafts';
import { stubMediaPlayback } from '../shell/harness';

const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

/** The fake API hides deleted films, so serve the same asset as deleted from a wrapped GET. */
function renderDeleted(who: string, path = ASSET) {
  workspaceStore.reset();
  draftStore.reset();
  const api = createFakeApi({ latencyMs: 0, signedInAs: who });
  const real = api.media.asset.bind(api.media);
  api.media.asset = async (id: string) => ({ ...(await real(id)), status: 'deleted' as const });
  return render(
    <ApiProvider api={api}>
      <AuthProvider>
        <RouterProvider router={createTestRouter(path)} />
      </AuthProvider>
    </ApiProvider>,
  );
}

describe('flow: deleted film notice', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('says the film was deleted, shows no player and no Delete control, even for the head coach', async () => {
    renderDeleted('user-head');
    const notice = await screen.findByTestId('deleted-notice');
    expect(notice).toHaveTextContent('This film was deleted. The video can no longer be played. Its plays, labels and any plan notes that cite it stay on record.');
    expect(notice).not.toHaveTextContent(/Deleted on/);
    expect(screen.queryByRole('button', { name: 'Delete this film' })).not.toBeInTheDocument();
    expect(document.querySelector('video')).toBeNull();
  });

  it('names the requested timestamp when an evidence link lands on a deleted film', async () => {
    renderDeleted('user-head', `${ASSET}&t=42`);
    const notice = await screen.findByTestId('deleted-notice');
    expect(notice).toHaveTextContent('This film was deleted; the cited snap at 0:42 is no longer available.');
    expect(document.querySelector('video')).toBeNull();
  });

  it.each(['-5', 'abc', 'NaN'])('does not cite a time for an invalid ?t=%s on a deleted film', async (t) => {
    renderDeleted('user-head', `${ASSET}&t=${t}`);
    const notice = await screen.findByTestId('deleted-notice');
    expect(notice).toHaveTextContent('This film was deleted. The video can no longer be played.');
    expect(notice).not.toHaveTextContent('cited snap');
  });

  it('has no axe violations (colour contrast off)', async () => {
    const { container } = renderDeleted('user-head');
    await screen.findByTestId('deleted-notice');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  }, 60000);
});
