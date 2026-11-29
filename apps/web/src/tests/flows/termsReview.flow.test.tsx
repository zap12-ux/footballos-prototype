import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp } from '../shell/harness';
import type { Term } from '../../api/contracts';

const PLAYBOOK = '/app/playbook?unit=offense';
const WHEN = '2026-10-10T12:30:00.000Z';

function term(id: string, name: string, status: Term['status'], over: Partial<Term> = {}): Term {
  return {
    id, teamId: 'team-hawks', versionId: 'pbv-off-2', term: name, definition: `${name} means something specific.`,
    sources: [{ documentId: 'pbdoc-off-1', pageNumber: 3, excerpt: `${name} — definition` }], status, basis: 'text', note: '',
    decidedBy: null, decidedAt: null, version: 1, createdAt: WHEN, updatedAt: WHEN, ...over,
  } as Term;
}

/** Stateful stand-in for the two term routes; records every call. */
function fakeTermsServer(initial: Term[], opts: { listFails?: boolean; patchFails?: boolean } = {}) {
  const terms = initial.map((t) => ({ ...t }));
  const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (method === 'GET' && url.endsWith('/playbook/versions/pbv-off-2/terms')) {
      if (opts.listFails) return json({ error: { code: 'internal', message: 'Terms store is down', details: {} } }, 500);
      return json({ items: terms });
    }
    const m = /\/api\/v1\/terms\/([^/]+)$/.exec(url);
    if (method === 'PATCH' && m) {
      if (opts.patchFails) return json({ error: { code: 'conflict', message: 'Someone else changed this term', details: {} } }, 409);
      const t = terms.find((x) => x.id === m[1])!;
      Object.assign(t, { status: JSON.parse(String(init?.body)).status, version: t.version + 1 });
      return json({ term: t });
    }
    return json({ error: { code: 'not_found', message: 'nope', details: {} } }, 404);
  });
  return { fn, terms, calls };
}

const SEED = () => [term('t-1', 'Trips', 'proposed'), term('t-2', 'Nickel', 'approved'), term('t-3', 'Bone', 'proposed')];

async function open(who: string) {
  const utils = renderApp(PLAYBOOK, { signedInAs: who });
  const heading = await screen.findByRole('heading', { level: 2, name: /^Terms/ });
  return { ...utils, section: heading.closest('section') as HTMLElement };
}

describe('flow: terms review (backlog 18)', () => {
  let server: ReturnType<typeof fakeTermsServer>;
  beforeEach(() => {
    server = fakeTermsServer(SEED());
    vi.stubGlobal('fetch', server.fn);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('lists terms with definition, source and status, proposed first', async () => {
    const { section } = await open('user-oc');
    expect(await screen.findByRole('heading', { level: 2, name: /^Terms \(3\)/ })).toBeInTheDocument();
    const groups = within(section).getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(groups).toEqual(['Proposed (2)', 'Approved (1)']);
    const row = within(section).getByTestId('term-t-1');
    expect(within(row).getByText('Trips')).toBeInTheDocument();
    expect(within(row).getByText('Trips means something specific.')).toBeInTheDocument();
    expect(within(row).getByText(/Source: .*page 3 — “Trips — definition”/)).toBeInTheDocument();
    expect(within(row).getByText('Proposed')).toBeInTheDocument();
    expect(within(section).getByTestId('term-t-2')).toHaveTextContent('Approved');
  });

  it('accept sends PATCH approved with the term version, updates the tag and announces it', async () => {
    const user = userEvent.setup();
    const { section } = await open('user-oc');
    await user.click(await screen.findByRole('button', { name: 'Accept term Trips' }));
    await waitFor(() => expect(within(screen.getByTestId('term-t-1')).getByText('Approved')).toBeInTheDocument());
    const patch = server.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toMatch(/\/api\/v1\/terms\/t-1$/);
    expect(patch.body).toEqual({ expectedVersion: 1, status: 'approved' });
    expect(within(section).getAllByRole('status').some((s) => /Accepted term Trips\./.test(s.textContent ?? ''))).toBe(true);
    expect(within(section).getByRole('heading', { level: 3, name: 'Proposed (1)' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: /^Terms/ })).toHaveFocus());
  });

  it('reject sends PATCH rejected and moves the term to Rejected', async () => {
    const user = userEvent.setup();
    const { section } = await open('user-head');
    await user.click(await screen.findByRole('button', { name: 'Reject term Bone' }));
    await waitFor(() => expect(within(screen.getByTestId('term-t-3')).getByText('Rejected')).toBeInTheDocument());
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ expectedVersion: 1, status: 'rejected' });
    expect(within(section).getByRole('heading', { level: 3, name: 'Rejected (1)' })).toBeInTheDocument();
  });

  it('a failed decision shows the server message and leaves the term proposed', async () => {
    server = fakeTermsServer(SEED(), { patchFails: true });
    vi.stubGlobal('fetch', server.fn);
    const user = userEvent.setup();
    await open('user-oc');
    await user.click(await screen.findByRole('button', { name: 'Accept term Trips' }));
    expect(await screen.findByText(/Someone else changed this term/)).toBeInTheDocument();
    expect(within(screen.getByTestId('term-t-1')).getByText('Proposed')).toBeInTheDocument();
  });

  it.each(['user-ol', 'user-analyst', 'user-dc'])('%s cannot decide: no buttons, and the page says who can', async (who) => {
    // user-dc coordinates defense and special teams, not offense.
    const { section } = await open(who);
    await screen.findByRole('heading', { level: 2, name: /^Terms \(3\)/ });
    expect(within(section).queryByRole('button')).toBeNull();
    expect(within(section).getByText(/Only the head coach, or a coordinator for this unit/)).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    server = fakeTermsServer([]);
    vi.stubGlobal('fetch', server.fn);
    const { section } = await open('user-oc');
    // The list reloads once when the documents arrive (reloadKey), so wait for the settled state, not for one DOM node.
    await waitFor(() => {
      expect(within(section).getByText('No terms were found in this document.')).toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 2, name: /^Terms \(0\)/ })).toBeInTheDocument();
    });
  });

  it('shows the error state with the server message and recovers on Try again', async () => {
    server = fakeTermsServer(SEED(), { listFails: true });
    vi.stubGlobal('fetch', server.fn);
    const user = userEvent.setup();
    const { section } = await open('user-oc');
    expect(await within(section).findByRole('alert')).toHaveTextContent(/Terms store is down/);
    vi.stubGlobal('fetch', fakeTermsServer(SEED()).fn);
    await user.click(within(section).getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { level: 2, name: /^Terms \(3\)/ })).toBeInTheDocument();
  });

  it('has no axe violations (colour contrast off) and a sensible heading order', async () => {
    const { container, section } = await open('user-oc');
    await screen.findByRole('heading', { level: 2, name: /^Terms \(3\)/ });
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    expect(within(section).getAllByRole('heading').map((h) => Number(h.tagName[1]))).toEqual([2, 3, 3]);
    const all = Array.from(container.querySelectorAll('h1,h2,h3,h4')).map((h) => Number(h.tagName[1]));
    all.forEach((l, i) => i > 0 && expect(l - all[i - 1]).toBeLessThanOrEqual(1));
  }, 60000);
});
