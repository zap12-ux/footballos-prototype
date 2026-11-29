import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../api';
import { renderApp, stubMediaPlayback } from '../shell/harness';

const ASSET = '/app/film/asset-westmoor-1?game=game-w10';

describe('flow: film upload failure and label review conflicts', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('a label saved from a stale view is refused with the version message and nothing is overwritten', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(ASSET, { signedInAs: 'user-head' });
    await screen.findByRole('heading', { level: 3, name: /^Labels \(384\)/ });
    await user.click(screen.getByRole('button', { name: /^Formation for play 5: i_form, Inferred, confident/ }));
    const panel = await screen.findByRole('complementary', { name: /Formation · play 5/ });
    // Another coach reviews the same labels first.
    const labels = await api.labels.forAsset('asset-westmoor-1');
    const stale = labels.filter((l) => l.inferred && !l.inferred.abstained && l.accepted.status === 'inferred');
    expect(stale.length).toBeGreaterThan(0);
    for (const l of stale) await api.labels.correct(l.id, { expectedVersion: l.version, accepted: { status: 'accepted', value: null } });
    await user.click(within(panel).getByRole('button', { name: /Save label/ }));
    await waitFor(() => expect(within(panel).getAllByRole('alert').map((a) => a.textContent).join(' ')).toMatch(/Label version 1 expected, current is 2/));
    expect(within(panel).queryByText(/Label saved/)).not.toBeInTheDocument();
  });

  it('a failed upload says so, keeps the chosen file, and a second Start upload completes', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/app/film?game=game-w10', { signedInAs: 'user-head' });
    await screen.findByRole('heading', { level: 1, name: /^Our Team Film$/ });
    const original = api.media.putChunk;
    api.media.putChunk = async () => {
      throw new ApiError('payload_too_large', 'Chunks may be at most 8 bytes.', 413);
    };
    const file = new File([new Uint8Array(3000)], 'retry-fixture.mp4', { type: 'video/mp4' });
    await user.upload(screen.getByLabelText(/Video file/), file);
    await user.click(screen.getByRole('button', { name: /Start upload/ }));
    const status = await screen.findByTestId('upload-status');
    await waitFor(() => expect(status).toHaveTextContent(/Upload failed/), { timeout: 10_000 });
    expect(status).toHaveTextContent(/Chunks may be at most 8 bytes/);
    expect(screen.getByRole('button', { name: /Start upload/ })).toBeEnabled();

    api.media.putChunk = original;
    await user.click(screen.getByRole('button', { name: /Start upload/ }));
    await waitFor(() => expect(screen.getByTestId('upload-status')).toHaveTextContent(/Upload complete; processing has started/), { timeout: 10_000 });
  }, 30_000);
});
