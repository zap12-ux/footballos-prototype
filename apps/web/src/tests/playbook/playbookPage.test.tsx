import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { RouterProvider } from 'react-router';
import type { Api, Me } from '../../api/api';
import { createHttpApi } from '../../api/http';
import { ApiProvider } from '../../api/hooks';
import type { Role } from '../../api/contracts';
import { createTestRouter } from '../../app/router';
import { AuthProvider } from '../../auth/AuthContext';
import { draftStore } from '../../workspace/drafts';
import { workspaceStore } from '../../workspace/store';
import { createFakeApi } from '../fakeApi';
import { createFakePlaybookServer, draftVersion, existingDocument, proposedConcept, type FakePlaybookServer } from './fakePlaybookServer';

const HEAD = 'user-head';

/**
 * The whole shell on the shared fake `Api` (sign-in, team, season), with the playbook and upload
 * calls answered by a fake `fetch` that behaves like apps/api. The document create call is not
 * part of `Api`, so it reaches the same fake through the global `fetch`.
 */
function renderPlaybook(server: FakePlaybookServer, options: { signedInAs?: string; role?: Role; path?: string; noSeason?: boolean } = {}) {
  workspaceStore.reset();
  draftStore.reset();
  vi.stubGlobal('fetch', server.fetch);
  const shell = createFakeApi({ latencyMs: 0, signedInAs: options.signedInAs ?? HEAD });
  const http = createHttpApi({ fetchImpl: server.fetch });
  const api: Api = {
    ...shell,
    auth: {
      ...shell.auth,
      me: async (): Promise<Me | null> => {
        const me = await shell.auth.me();
        if (!me || !options.role) return me;
        return { ...me, memberships: me.memberships.map((m) => ({ ...m, role: options.role! })) };
      },
    },
    playbook: http.playbook,
    media: http.media,
    // A brand-new team: no season yet.
    seasons: options.noSeason ? { ...shell.seasons, list: async () => [] } : shell.seasons,
  };
  const utils = render(
    <ApiProvider api={api}>
      <AuthProvider>
        <RouterProvider router={createTestRouter(options.path ?? '/app/playbook?unit=offense')} />
      </AuthProvider>
    </ApiProvider>,
  );
  return { ...utils, api };
}

/** The form's own unit select (the context bar has another one labelled "Unit"). */
const uploadUnit = () => within(screen.getByTestId('document-upload')).getByLabelText(/^Unit$/);

const pdf = (name = 'Install.pdf', size = 2000) => new File([new Uint8Array(size).fill(7)], name, { type: 'application/pdf' });

async function chooseAndStart(user: ReturnType<typeof userEvent.setup>, file: File) {
  const input = await screen.findByLabelText(/Playbook document/);
  await user.upload(input, file);
  await user.click(screen.getByRole('button', { name: /^Start upload$/ }));
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('playbook document upload', () => {
  it('head coach: create, PUT, complete, then the document moves from extracting to review by itself and its concepts appear', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByRole('heading', { level: 1, name: /^Playbook$/ });
    expect(await screen.findByText('No offense documents uploaded.')).toBeInTheDocument();
    expect(screen.queryByText(/wired in the next milestone/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Playbook document/)).toHaveAttribute('accept', '.pdf,.txt,.md');
    expect(uploadUnit()).toHaveValue('offense');

    await chooseAndStart(user, pdf('Winchester_install.pdf'));
    const status = await screen.findByTestId('document-upload-status');
    expect(await within(status).findByText(/Upload complete: Winchester_install\.pdf/)).toBeInTheDocument();
    expect(status.closest('[role="status"]')).not.toBeNull();

    // Request sequence: the team-level create, one PUT for the whole file, complete. Never the film route.
    const writes = server.requests.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.url.replace(/up-\d+/, 'up-N')}`);
    expect(writes.slice(0, 3)).toEqual([expect.stringMatching(/^POST \/api\/v1\/teams\/[^/]+\/playbook\/documents$/), 'PUT /api/v1/uploads/up-N', 'POST /api/v1/uploads/up-N/complete']);
    expect(server.requests.some((r) => r.url.includes('/games/'))).toBe(false);
    const create = server.requests.find((r) => r.method === 'POST')!;
    expect(create.jsonBody).toMatchObject({ filename: 'Winchester_install.pdf', byteSize: 2000, mimeType: 'application/pdf', unit: 'offense' });
    expect(create.jsonBody).not.toHaveProperty('context');
    expect(server.requests.find((r) => r.method === 'PUT')?.headers['content-range']).toBe('bytes 0-1999/2000');

    // The row appears as extracting with the job behind it, then finishes without a reload.
    const row = await screen.findByTestId('document-doc-new-1');
    expect(within(row).getByText('Winchester install')).toBeInTheDocument();
    expect(await within(row).findByText(/Extraction running; concepts will appear as proposals/)).toBeInTheDocument();
    expect(await within(row).findByText(/2 concepts proposed from the text on each page/, {}, { timeout: 9000 })).toBeInTheDocument();
    expect(await within(row).findByText(/1 term found; review them under Terms below/)).toBeInTheDocument();
    expect(within(row).getByText(/Offense · 3 pages/)).toHaveTextContent('version: Draft from Winchester install (draft)');

    // Proposals are listed with the document they came from, awaiting a coach decision.
    expect(await screen.findByRole('heading', { level: 3, name: /^Proposed \(2\)/ })).toBeInTheDocument();
    expect(screen.getByText(/Source: Winchester install, page 1 — “1\. Inside Zone Right”/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Approve$/ })).toHaveLength(2);
  });

  it('the unit selector follows the tab, and a document can be filed under another unit', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByRole('heading', { level: 1, name: /^Playbook$/ });
    await user.click(await screen.findByRole('tab', { name: /^Defense$/ }));
    await waitForUnitValue('defense');
    await user.selectOptions(uploadUnit(), 'special_teams');
    await user.type(screen.getByLabelText(/Title \(optional\)/), 'Punt cover rules');
    await chooseAndStart(user, pdf('punt.pdf'));
    expect(await screen.findByText(/Upload complete: punt\.pdf/)).toBeInTheDocument();
    expect(server.requests.find((r) => r.method === 'POST')?.jsonBody).toMatchObject({ unit: 'special_teams', title: 'Punt cover rules' });
    expect(screen.getByText(/It was added to Special teams/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Show Special teams documents/ }));
    expect(screen.getByRole('tab', { name: /^Special teams$/ })).toHaveAttribute('aria-selected', 'true');
    expect(uploadUnit()).toHaveValue('special_teams');
    expect(await screen.findByText('Punt cover rules')).toBeInTheDocument();
  });

  it('asks for a file first and refuses an empty one, without calling the server', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByTestId('document-upload');
    await user.click(screen.getByRole('button', { name: /^Start upload$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a PDF, TXT or MD file first.');
    expect(screen.getByLabelText(/Playbook document/)).toHaveAccessibleDescription(/Choose a PDF, TXT or MD file first\./);
    await user.upload(screen.getByLabelText(/Playbook document/), new File([], 'empty.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: /^Start upload$/ }));
    expect(await screen.findByText(/That file is empty/)).toBeInTheDocument();
    expect(server.requests.filter((r) => r.method !== 'GET')).toHaveLength(0);
  });

  it('a file type the server does not take is explained in an alert and nothing is added', async () => {
    // A browser lets the coach switch the picker to "All files"; the server is the authority on type.
    const user = userEvent.setup({ applyAccept: false });
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByTestId('document-upload');
    await chooseAndStart(user, new File(['x'], 'notes.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    const status = await screen.findByTestId('document-upload-status');
    await within(status).findByText('Upload failed.');
    expect(status).toHaveAttribute('role', 'alert');
    expect(status).toHaveTextContent('That file type is not accepted. This server takes PDF, TXT, MD documents.');
    expect(server.documents).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^Start upload$/ })).toBeEnabled();
  });

  it('the same file twice says it is a duplicate and names the existing document', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer({ seed: { documents: [existingDocument('doc-old', 'offense', 'Base offense install', 'asset-existing')] } });
    server.upload.knownHashes.set('server-hash-of-2000', 'asset-existing');
    renderPlaybook(server);
    expect(await screen.findByText('Base offense install')).toBeInTheDocument();
    await chooseAndStart(user, pdf('base.pdf'));
    const status = await screen.findByTestId('document-upload-status');
    expect(await within(status).findByText('This file is already in the playbook.')).toBeInTheDocument();
    expect(await within(status).findByText(/“Base offense install” \(Offense\) already holds this exact file; nothing was added\./)).toBeInTheDocument();
    expect(status.closest('[role="status"]')).not.toBeNull();
    // The discarded upload left no second row behind.
    expect(screen.getAllByTestId(/^document-/).filter((el) => el.tagName === 'LI')).toHaveLength(1);
  });

  it('a failed extraction shows the reason once, says what to do, and offers no Retry when the job is not retryable', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await chooseAndStart(user, pdf('corrupt.pdf'));
    const row = await screen.findByTestId('document-doc-new-1');
    const failed = await within(row).findByText(/Extraction failed\./, {}, { timeout: 9000 });
    // The coach reads the reason once, without the machine code, and is told what to do; the job row carries it.
    const callout = failed.closest('[role="alert"]');
    expect(callout).toHaveTextContent('This file cannot be read as it is. Upload a corrected copy.');
    expect(callout).not.toHaveTextContent('invalid_document');
    expect(within(row).getAllByText(/The PDF could not be read\./)).toHaveLength(1);
    expect(within(row).getAllByRole('alert').some((el) => el.textContent?.includes('The PDF could not be read.') && el.classList.contains('field-error'))).toBe(true);
    // The job says the error is not retryable, so no Retry is offered.
    expect(within(row).queryByRole('button', { name: /^Retry$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: /^Proposed/ })).not.toBeInTheDocument();
  });

  it('a failed extraction the job calls retryable offers Retry and says when to use it', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await chooseAndStart(user, pdf('flaky.pdf'));
    const row = await screen.findByTestId('document-doc-new-1');
    const failed = await within(row).findByText(/Extraction failed\./, {}, { timeout: 9000 });
    expect(failed.closest('[role="alert"]')).toHaveTextContent('Use Retry below if you think the file is fine, or upload a corrected copy.');
    expect(within(row).getByRole('button', { name: /^Retry$/ })).toBeInTheDocument();
  });

  it('pages that were read but gave nothing say so, with the extractor warnings and why', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await chooseAndStart(user, pdf('scan.pdf'));
    const row = await screen.findByTestId('document-doc-new-1');
    expect(await within(row).findByText('Pages were read, but no concepts were proposed from them.', {}, { timeout: 9000 })).toBeInTheDocument();
    expect(within(row).getByText('Page 1 has no text layer; OCR is off.')).toBeInTheDocument();
    expect(within(row).getByText(/1 page had no readable text \(for example a scanned picture of a page\), so nothing was proposed from it\./)).toBeInTheDocument();
    // The server's own count sentence is not repeated under the plain one.
    expect(within(row).queryByText(/1 page read; nothing proposed\./)).not.toBeInTheDocument();
  });

  it('the live region is mounted before the upload starts, and Start keeps keyboard focus while it runs', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    const form = await screen.findByTestId('document-upload');
    const live = within(form).getByRole('status');
    expect(live).toBeEmptyDOMElement();
    await user.upload(await screen.findByLabelText(/Playbook document/), pdf());
    const start = screen.getByRole('button', { name: /^Start upload$/ });
    await user.click(start);
    // The same region carries the progress and the result; the button is aria-disabled, never removed from focus.
    expect(await within(live).findByText(/Upload complete: Install\.pdf/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Start upload$/ })).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Start upload$/ })).not.toHaveAttribute('aria-disabled');
  });

  it('a failed upload is announced as its own alert, outside the status region', async () => {
    const user = userEvent.setup({ applyAccept: false });
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByTestId('document-upload');
    await chooseAndStart(user, new File(['x'], 'notes.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    const status = await screen.findByTestId('document-upload-status');
    await within(status).findByText('Upload failed.');
    expect(status).toHaveAttribute('role', 'alert');
    expect(status.closest('[role="status"]')).toBeNull();
  });

  it('after "Show <unit> documents" focus lands on the Documents heading, not on a removed link', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer();
    renderPlaybook(server);
    await screen.findByRole('heading', { level: 1, name: /^Playbook$/ });
    await waitForUnitValue('offense');
    await user.selectOptions(uploadUnit(), 'special_teams');
    await user.upload(await screen.findByLabelText(/Playbook document/), pdf('punt.pdf'));
    await user.click(screen.getByRole('button', { name: /^Start upload$/ }));
    await user.click(await screen.findByRole('button', { name: /Show Special teams documents/ }));
    expect(await screen.findByText('punt')).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole('heading', { level: 2, name: /^Documents$/ })).toHaveFocus());
  });

  it('a team with no season is asked to add one first: no upload form, a link to Schedule', async () => {
    const server = createFakePlaybookServer();
    renderPlaybook(server, { noSeason: true });
    const notice = await screen.findByTestId('document-upload-needs-season');
    expect(notice).toHaveTextContent('Add a season first');
    expect(within(notice).getByRole('link', { name: /Add a season on the Schedule page/ })).toHaveAttribute('href', expect.stringContaining('/app/schedule'));
    expect(screen.queryByTestId('document-upload')).not.toBeInTheDocument();
    expect(await screen.findByText('No offense documents uploaded.')).toBeInTheDocument();
    expect(screen.queryByText(/playbook document above/)).not.toBeInTheDocument();
  });

  it('a document whose proposals were dropped for lack of a season says so instead of implying they are waiting', async () => {
    const server = createFakePlaybookServer({
      seed: {
        documents: [
          {
            ...existingDocument('d-drop', 'offense', 'Dropped one', 'a-drop', 'review'),
            extraction: { basis: 'text', note: '9 concept(s) and 6 term(s) proposed from 3 page(s).', warnings: ['No season exists for this team, so the proposals could not be stored; create a season and re-run the extraction.'], conceptsProposed: 0, termsProposed: 0, pagesWithoutText: 0 },
          },
        ],
      },
    });
    renderPlaybook(server);
    const row = await screen.findByTestId('document-d-drop');
    expect(within(row).getByText('No proposals were saved.')).toBeInTheDocument();
    // The server's own count sentence is not repeated.
    expect(within(row).queryByText(/concept\(s\)/)).not.toBeInTheDocument();
  });

  it('"Show proposed concepts" moves focus to the Concepts heading and says which version it opens', async () => {
    const user = userEvent.setup();
    const server = createFakePlaybookServer({
      seed: {
        documents: [existingDocument('d-rev', 'offense', 'Review one', 'a-rev', 'review')],
        versions: [draftVersion('ver-1', 'offense', 'Spring draft')],
        concepts: [proposedConcept({ id: 'c1', versionId: 'ver-1', name: 'Power Left' })],
      },
    });
    renderPlaybook(server);
    await screen.findByText('Power Left');
    await user.click(screen.getByRole('button', { name: /^Show proposed concepts in Spring draft$/ }));
    expect(screen.getByRole('heading', { level: 2, name: /^Concepts in Spring draft/ })).toHaveFocus();
  });

  it('an interrupted upload (document still "uploaded") says what to do about it', async () => {
    const server = createFakePlaybookServer({ seed: { documents: [existingDocument('doc-half', 'offense', 'Half sent', 'asset-half', 'uploaded')] } });
    renderPlaybook(server);
    const row = await screen.findByTestId('document-doc-half');
    expect(within(row).getByText(/Waiting for the file to arrive\. If the upload was interrupted, choose the file again above; an unfinished upload is removed by the server after 24 hours\./)).toBeInTheDocument();
  });
});

describe('playbook document upload by role', () => {
  it('a viewer reads the playbook and is told why there is no upload control', async () => {
    const server = createFakePlaybookServer({
      seed: {
        documents: [existingDocument('doc-1', 'offense', 'Base offense install', 'asset-1', 'review')],
        versions: [draftVersion('ver-1', 'offense', 'Spring draft')],
        concepts: [proposedConcept({ id: 'c1', versionId: 'ver-1', name: 'Power Left' })],
      },
    });
    renderPlaybook(server, { role: 'viewer' });
    const denied = await screen.findByTestId('document-upload-denied');
    expect(denied).toHaveTextContent('Your role (Viewer) can read the playbook but not upload to it.');
    expect(screen.queryByLabelText(/Playbook document/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Start upload/ })).not.toBeInTheDocument();
    expect(await screen.findByText('Base offense install')).toBeInTheDocument();
    expect(await screen.findByText('Power Left')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve$/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the head coach, or a coordinator for this unit, can approve or reject proposals\./)).toBeInTheDocument();
  });

  it('a position coach can upload but is told they cannot approve proposals', async () => {
    const server = createFakePlaybookServer({
      seed: { versions: [draftVersion('ver-1', 'offense', 'Spring draft')], concepts: [proposedConcept({ id: 'c1', versionId: 'ver-1', name: 'Power Left' })] },
    });
    renderPlaybook(server, { signedInAs: 'user-ol' });
    expect(await screen.findByLabelText(/Playbook document/)).toBeInTheDocument();
    expect(await screen.findByText(/Only the head coach, or a coordinator for this unit, can approve or reject proposals\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve$/ })).not.toBeInTheDocument();
  });
});

describe('playbook page accessibility', () => {
  it('the upload form with documents in every state has no axe violations', async () => {
    const server = createFakePlaybookServer({
      seed: {
        documents: [
          existingDocument('d-up', 'offense', 'Half sent', 'a-up', 'uploaded'),
          existingDocument('d-ex', 'offense', 'Extracting one', 'a-ex', 'extracting'),
          { ...existingDocument('d-fail', 'offense', 'Failed one', 'a-fail', 'failed'), extraction: { basis: 'none', note: 'invalid_document: The PDF could not be read.', warnings: [], conceptsProposed: 0, termsProposed: 0, pagesWithoutText: 0 } },
          { ...existingDocument('d-rev', 'offense', 'Review one', 'a-rev', 'review'), extraction: { basis: 'text', note: '2 concepts proposed.', warnings: ['Page 3 has no text layer; OCR is off.'], conceptsProposed: 2, termsProposed: 1, pagesWithoutText: 1 } },
        ],
        versions: [draftVersion('ver-1', 'offense', 'Spring draft')],
        concepts: [proposedConcept({ id: 'c1', versionId: 'ver-1', name: 'Power Left' })],
      },
    });
    const { container } = renderPlaybook(server);
    await screen.findByText('Power Left');
    await screen.findByTestId('document-d-rev');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.help} — ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    // Heading levels never skip: h1 > h2 (upload, documents, versions, concepts) > h3.
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
    levels.forEach((level, i) => {
      if (i > 0) expect(level - levels[i - 1]).toBeLessThanOrEqual(1);
    });
  }, 60000);
});

async function waitForUnitValue(unit: string) {
  await vi.waitFor(() => expect(uploadUnit()).toHaveValue(unit));
}
