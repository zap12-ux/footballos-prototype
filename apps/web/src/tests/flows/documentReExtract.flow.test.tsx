import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { RouterProvider } from 'react-router';
import type { Api } from '../../api/api';
import { createHttpApi } from '../../api/http';
import { ApiProvider } from '../../api/hooks';
import { createTestRouter } from '../../app/router';
import { AuthProvider } from '../../auth/AuthContext';
import { draftStore } from '../../workspace/drafts';
import { workspaceStore } from '../../workspace/store';
import { createFakeApi } from '../fakeApi';
import { createFakePlaybookServer, existingDocument } from '../playbook/fakePlaybookServer';

type Mode = 'ok' | 'forbidden' | 'running' | 'deleted' | 'offline';

function setup(who: string, mode: Mode = 'ok') {
  workspaceStore.reset();
  draftStore.reset();
  const server = createFakePlaybookServer({
    seed: {
      documents: [
        existingDocument('doc-1', 'offense', 'Base offense install', 'asset-d1', 'review'),
        existingDocument('doc-2', 'offense', 'Red zone sheet', 'asset-d2', 'extracting'),
        existingDocument('doc-3', 'offense', 'Tempo notes', 'asset-d3', 'failed'),
        existingDocument('doc-4', 'offense', 'Blank pages', 'asset-d4', 'extracted'),
        existingDocument('doc-5', 'offense', 'Half upload', 'asset-d5', 'uploaded'),
      ],
    },
  });
  const posts: { path: string; credentials: unknown }[] = [];
  const state = { mode };
  const err = (status: number, code: string, details: Record<string, unknown> = {}) =>
    new Response(JSON.stringify({ error: { code, message: 'server words', details } }), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const m = /\/api\/v1\/playbook\/documents\/([^/?]+)\/re-extract$/.exec(String(input));
    if (m && init?.method === 'POST') {
      posts.push({ path: new URL(String(input), 'http://x').pathname, credentials: init.credentials });
      if (state.mode === 'offline') throw new TypeError('Failed to fetch');
      if (state.mode === 'forbidden') return err(403, 'forbidden');
      if (state.mode === 'running') return err(409, 'conflict', { reason: 'already_running' });
      if (state.mode === 'deleted') return err(409, 'conflict', { reason: 'deleted' });
      return new Response(JSON.stringify({ job: { id: 'job-x' } }), { status: 202, headers: { 'content-type': 'application/json' } });
    }
    return server.fetch(input, init);
  });
  vi.stubGlobal('fetch', fetchFn);
  const shell = createFakeApi({ latencyMs: 0, signedInAs: who });
  const http = createHttpApi({ fetchImpl: fetchFn });
  const api: Api = { ...shell, playbook: http.playbook, media: http.media };
  const utils = render(
    <ApiProvider api={api}>
      <AuthProvider>
        <RouterProvider router={createTestRouter('/app/playbook?unit=offense')} />
      </AuthProvider>
    </ApiProvider>,
  );
  return { ...utils, posts, state };
}

const AGAIN = { name: 'Run extraction again' };

describe('flow: run extraction again', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the button only for review, extracted and failed rows, and only to people who may decide', async () => {
    const head = setup('user-head');
    await screen.findByText('Base offense install');
    for (const id of ['doc-1', 'doc-3', 'doc-4']) expect(within(screen.getByTestId(`document-${id}`)).getByRole('button', AGAIN)).toBeInTheDocument();
    for (const id of ['doc-2', 'doc-5']) expect(within(screen.getByTestId(`document-${id}`)).queryByRole('button', AGAIN)).not.toBeInTheDocument();
    const btn = within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN);
    expect(btn).toHaveAccessibleDescription('Replaces proposals nobody has decided yet. Approved and rejected items stay.');
    head.unmount();
    const u = setup('user-analyst');
    await screen.findByText('Base offense install');
    expect(screen.queryByRole('button', AGAIN)).not.toBeInTheDocument();
    u.unmount();
  });

  it('posts to the re-extract path and says extraction is running again', async () => {
    const user = userEvent.setup();
    const { posts } = setup('user-head');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN));
    await waitFor(() => expect(screen.getByTestId('re-extract-notice')).toHaveTextContent('Running extraction again for Base offense install.'));
    expect(posts).toEqual([{ path: '/api/v1/playbook/documents/doc-1/re-extract', credentials: 'include' }]);
  });

  it.each([
    ['running', 'This document is already being processed.'],
    ['deleted', 'The film file for this document was deleted.'],
    ['forbidden', 'You cannot run extraction for this document.'],
  ] as const)('maps %s to plain words and no running status', async (mode, words) => {
    const user = userEvent.setup();
    setup('user-head', mode);
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN));
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.getByTestId('re-extract-notice')).toBeEmptyDOMElement();
    expect(within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN)).toBeEnabled();
  });

  it('a network error can be retried with the same button', async () => {
    const user = userEvent.setup();
    const { state, posts } = setup('user-head', 'offline');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN));
    expect(await screen.findByText(/server could not be reached/)).toBeInTheDocument();
    state.mode = 'ok';
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', AGAIN));
    await waitFor(() => expect(screen.getByTestId('re-extract-notice')).toHaveTextContent('Running extraction again for Base offense install.'));
    expect(posts).toHaveLength(2);
  });

  it('has no axe violations (colour contrast off)', async () => {
    const { container } = setup('user-head');
    await screen.findByText('Base offense install');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
});
