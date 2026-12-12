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

const ASSET_ID = 'asset-westmoor-1';
const ASSET = `/app/film/${ASSET_ID}?game=game-w10`;

type Skip = { segmentId: string; reason: string; detail: string };
type Pick = (segmentIds: string[], rejectedIds: string[]) => Skip[];

/** Serve a succeeded infer job (newest) and the asset's latest per-play skips, chosen from the asset's real segments. */
async function renderWithJob(pick: Pick) {
  workspaceStore.reset();
  draftStore.reset();
  const api = createFakeApi({ latencyMs: 0, signedInAs: 'user-head' });
  const realJobs = api.media.jobs.bind(api.media);
  const realSegs = api.media.segments.bind(api.media);
  api.media.jobs = async (teamId, query) => {
    const list = await realJobs(teamId, query);
    const base = list[0]!;
    const job = { ...base, id: 'job-skip', assetId: ASSET_ID, kind: 'infer_labels' as const, status: 'succeeded' as const, error: null, createdAt: '2099-01-01T00:00:00.000Z' };
    return [job, ...list.filter((j) => j.id !== 'job-skip')];
  };
  api.labels.skippedPlays = async () => {
    const segs = await realSegs(ASSET_ID);
    const rejected = segs.filter((s) => s.reviewStatus === 'rejected').map((s) => s.id);
    return pick(segs.map((s) => s.id), rejected).map((s) => ({ ...s, jobId: 'job-skip' }));
  };
  const out = render(
    <ApiProvider api={api}>
      <AuthProvider>
        <RouterProvider router={createTestRouter(ASSET)} />
      </AuthProvider>
    </ApiProvider>,
  );
  // Inference runs on plays that are not rejected, so skips are counted against those.
  return { api, ...out, total: (await realSegs(ASSET_ID)).filter((x) => x.reviewStatus !== 'rejected').length };
}

describe('flow: skipped plays after inference', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('shows how many plays were skipped and a plain reason for each', async () => {
    const { total } = await renderWithJob((ids) => [
      { segmentId: ids[0]!, reason: 'provider_unavailable', detail: 'truncated_output: the answer hit the token limit' },
      { segmentId: ids[1]!, reason: 'provider_unavailable', detail: 'invalid_model_output: not JSON' },
    ]);
    const note = await screen.findByTestId('skipped-plays');
    expect(note).toHaveAttribute('role', 'status');
    expect(note).toHaveTextContent(`The model skipped 2 of ${total} plays.`);
    expect(note).toHaveTextContent('Play 1: the answer was cut off at the token limit (truncated_output)');
    expect(note).toHaveTextContent("Play 2: the model's answer could not be read (invalid_model_output)");
  });

  it('says so plainly when every play was skipped', async () => {
    const { total } = await renderWithJob((ids) => ids.map((segmentId) => ({ segmentId, reason: 'no_frames', detail: 'no frame extracted at 4 planned timestamps' })));
    const note = await screen.findByTestId('skipped-plays');
    expect(note).toHaveTextContent(`The model skipped all ${total} plays, so none got a label.`);
    expect(note).toHaveTextContent('no usable frames could be cut (no_frames)');
  });

  it('never shows a model server address in an unknown skip reason', async () => {
    await renderWithJob((ids) => [{ segmentId: ids[0]!, reason: 'provider_unavailable', detail: 'bad_request: Ollama at http://10.1.2.3:11434 answered 404 for /api/chat' }]);
    const note = await screen.findByTestId('skipped-plays');
    expect(note).toHaveTextContent('<model server>');
    expect(note.textContent).not.toMatch(/10\.1\.2\.3|11434|http:/);
  });

  it('counts skips against the plays inference runs on: a rejected play is not part of the total', async () => {
    const { api, total } = await renderWithJob((ids) => ids.slice(0, 1).map((segmentId) => ({ segmentId, reason: 'no_frames', detail: 'x' })));
    const all = (await api.media.segments(ASSET_ID)).length;
    expect(all).toBeGreaterThan(total);
    const note = await screen.findByTestId('skipped-plays');
    expect(note).toHaveTextContent(`The model skipped 1 of ${total} plays.`);
    expect(note).not.toHaveTextContent(`of ${all} plays`);
  });

  it('does not count a skip on a play that has since been rejected', async () => {
    const { total } = await renderWithJob((ids, rejected) => [
      { segmentId: rejected[0] ?? ids[0]!, reason: 'no_frames', detail: 'x' },
      { segmentId: ids.find((id) => !rejected.includes(id))!, reason: 'no_frames', detail: 'x' },
    ]);
    const note = await screen.findByTestId('skipped-plays');
    expect(note).toHaveTextContent(`The model skipped 1 of ${total} plays.`);
  });

  it('shows no callout when nothing was skipped', async () => {
    await renderWithJob(() => []);
    await screen.findByText(/Latest inference:/);
    expect(screen.queryByTestId('skipped-plays')).not.toBeInTheDocument();
  });

  it('has no axe violations (colour contrast off)', async () => {
    const { container } = await renderWithJob((ids) => [{ segmentId: ids[0]!, reason: 'provider_unavailable', detail: 'input_rejected: bad frames' }]);
    await screen.findByTestId('skipped-plays');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  }, 60000);
});
