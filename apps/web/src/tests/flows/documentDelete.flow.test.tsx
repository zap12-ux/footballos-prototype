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

type Mode = 'ok' | 'forbidden' | 'offline';

/** Playbook fake server plus the DELETE route, which records each call. */
function setup(who: string, mode: Mode = 'ok') {
  workspaceStore.reset();
  draftStore.reset();
  const server = createFakePlaybookServer({ seed: { documents: [existingDocument('doc-1', 'offense', 'Base offense install', 'asset-d1'), existingDocument('doc-2', 'offense', 'Red zone sheet', 'asset-d2')] } });
  const deletes: string[] = [];
  const state = { mode };
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const m = /\/api\/v1\/playbook\/documents\/([^/?]+)$/.exec(String(input));
    if (m && init?.method === 'DELETE') {
      deletes.push(m[1]!);
      expect(init.credentials).toBe('include');
      if (state.mode === 'offline') throw new TypeError('Failed to fetch');
      if (state.mode === 'forbidden') return new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Only the head coach deletes documents', details: {} } }), { status: 403, headers: { 'content-type': 'application/json' } });
      server.documents = server.documents.filter((d) => d.id !== m[1]);
      return new Response(null, { status: 204 });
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
  return { ...utils, deletes, state };
}

describe('flow: delete a playbook document (HC-06)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('only the head coach sees Delete on each document', async () => {
    const head = setup('user-head');
    await screen.findByText('Base offense install');
    expect(screen.getAllByRole('button', { name: /^Delete$/ })).toHaveLength(2);
    head.unmount();
    for (const who of ['user-oc', 'user-analyst']) {
      const u = setup(who);
      await screen.findByText('Base offense install');
      expect(screen.queryByRole('button', { name: /^Delete$/ })).not.toBeInTheDocument();
      u.unmount();
    }
  });

  it('Cancel after the first step sends nothing', async () => {
    const user = userEvent.setup();
    const { deletes } = setup('user-head');
    await screen.findByText('Base offense install');
    const row = screen.getByTestId('document-doc-1');
    await user.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(within(row).getByTestId('delete-confirm')).toHaveTextContent(/page images.*source reference.*This is recorded in the audit log\./);
    await user.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(within(row).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(deletes).toEqual([]);
  });

  it('confirming removes only that row, says so in a status, and focuses the Documents heading', async () => {
    const user = userEvent.setup();
    const { deletes } = setup('user-head');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Base offense install' }));
    await waitFor(() => expect(screen.queryByTestId('document-doc-1')).not.toBeInTheDocument());
    expect(deletes).toEqual(['doc-1']);
    expect(screen.getByTestId('document-doc-2')).toBeInTheDocument();
    expect(screen.getByTestId('delete-notice')).toHaveTextContent('Deleted Base offense install. Recorded in the audit log.');
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Documents' })).toHaveFocus());
  });

  it('a 403 says only the head coach can delete and keeps the row', async () => {
    const user = userEvent.setup();
    setup('user-head', 'forbidden');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Base offense install' }));
    expect(await screen.findByText('Only the head coach can delete.')).toBeInTheDocument();
    expect(screen.getByTestId('document-doc-1')).toBeInTheDocument();
    expect(screen.getByTestId('delete-notice')).toBeEmptyDOMElement();
  });

  it('a network error offers Try again that succeeds once the server is back', async () => {
    const user = userEvent.setup();
    const { state, deletes } = setup('user-head', 'offline');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete Base offense install' }));
    expect(await screen.findByText(/server could not be reached/)).toBeInTheDocument();
    state.mode = 'ok';
    await user.click(screen.getByRole('button', { name: /^Try again: delete/ }));
    await waitFor(() => expect(screen.queryByTestId('document-doc-1')).not.toBeInTheDocument());
    expect(deletes).toEqual(['doc-1', 'doc-1']);
  });

  it('has no axe violations (colour contrast off) with the confirm step open', async () => {
    const user = userEvent.setup();
    const { container } = setup('user-head');
    await screen.findByText('Base offense install');
    await user.click(within(screen.getByTestId('document-doc-1')).getByRole('button', { name: 'Delete' }));
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  });
});
