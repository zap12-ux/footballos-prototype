import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp } from '../shell/harness';
import type { Term } from '../../api/contracts';

const WHEN = '2026-10-10T12:30:00.000Z';
function term(id: string, name: string, status: Term['status']): Term {
  return {
    id, teamId: 'team-hawks', versionId: 'pbv-off-2', term: name, definition: `${name} means something specific.`,
    sources: [{ documentId: 'pbdoc-off-1', pageNumber: 3, excerpt: `${name} — definition` }], status, basis: 'text', note: '',
    decidedBy: null, decidedAt: null, version: 1, createdAt: WHEN, updatedAt: WHEN,
  } as Term;
}

function server(opts: { patchFails?: boolean } = {}) {
  const terms = [term('t-1', 'Trips', 'proposed'), term('t-2', 'Nickel', 'approved'), term('t-3', 'Bone', 'rejected')];
  const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (method === 'GET' && url.endsWith('/playbook/versions/pbv-off-2/terms')) return json({ items: terms });
    const m = /\/api\/v1\/terms\/([^/]+)$/.exec(url);
    if (method === 'PATCH' && m) {
      if (opts.patchFails) return json({ error: { code: 'conflict', message: 'Someone else changed this term', details: {} } }, 409);
      const t = terms.find((x) => x.id === m[1])!;
      const body = JSON.parse(String(init?.body));
      Object.assign(t, { term: body.term ?? t.term, definition: body.definition ?? t.definition, version: t.version + 1 });
      return json({ term: t });
    }
    return json({ error: { code: 'not_found', message: 'nope', details: {} } }, 404);
  });
  return { fn, calls };
}

async function open(who: string) {
  const utils = renderApp('/app/playbook?unit=offense', { signedInAs: who });
  await screen.findByRole('heading', { level: 2, name: /^Terms \(3\)/ });
  return { ...utils, section: screen.getByTestId('terms-review') };
}

describe('flow: edit a proposed term', () => {
  let srv: ReturnType<typeof server>;
  beforeEach(() => {
    srv = server();
    vi.stubGlobal('fetch', srv.fn);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('edits name and definition, sends PATCH, announces, and returns focus to Edit', async () => {
    const user = userEvent.setup();
    const { section } = await open('user-oc');
    await user.click(screen.getByRole('button', { name: 'Edit term Trips' }));
    const name = screen.getByLabelText('Term name');
    expect(name).toHaveFocus();
    await user.clear(name);
    await user.type(name, 'Trips Right');
    const def = screen.getByLabelText('Definition');
    await user.clear(def);
    await user.type(def, 'Three receivers to one side.');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(screen.getByTestId('term-t-1')).getByText('Trips Right')).toBeInTheDocument());
    expect(srv.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ expectedVersion: 1, term: 'Trips Right', definition: 'Three receivers to one side.' });
    expect(within(section).getAllByRole('status').some((s) => s.textContent === 'Saved term Trips Right.')).toBe(true);
    expect(within(screen.getByTestId('term-t-1')).getByText('Three receivers to one side.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit term Trips Right' })).toHaveFocus());
  });

  it('validates empty and too-long values without calling the server', async () => {
    const user = userEvent.setup();
    await open('user-oc');
    await user.click(screen.getByRole('button', { name: 'Edit term Trips' }));
    await user.clear(screen.getByLabelText('Term name'));
    await user.clear(screen.getByLabelText('Definition'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter the term name.')).toBeInTheDocument();
    expect(screen.getByText('Enter a definition.')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Term name'));
    await user.paste('x'.repeat(121));
    await user.click(screen.getByLabelText('Definition'));
    await user.paste('y'.repeat(4001));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Keep the term name to 120 characters or fewer.')).toBeInTheDocument();
    expect(screen.getByText('Keep the definition to 4000 characters or fewer.')).toBeInTheDocument();
    expect(srv.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('Cancel discards changes and puts focus back on Edit', async () => {
    const user = userEvent.setup();
    await open('user-head');
    await user.click(screen.getByRole('button', { name: 'Edit term Trips' }));
    await user.type(screen.getByLabelText('Term name'), ' changed');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(within(screen.getByTestId('term-t-1')).getByText('Trips')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit term Trips' })).toHaveFocus());
    expect(srv.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('shows the server message on failure and keeps the form open', async () => {
    srv = server({ patchFails: true });
    vi.stubGlobal('fetch', srv.fn);
    const user = userEvent.setup();
    await open('user-oc');
    await user.click(screen.getByRole('button', { name: 'Edit term Trips' }));
    await user.type(screen.getByLabelText('Term name'), '2');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Someone else changed this term/)).toBeInTheDocument();
    expect(screen.getByLabelText('Term name')).toHaveValue('Trips2');
  });

  it('approved and rejected terms have no Edit', async () => {
    const { section } = await open('user-oc');
    expect(within(screen.getByTestId('term-t-2')).queryByRole('button')).toBeNull();
    expect(within(screen.getByTestId('term-t-3')).queryByRole('button')).toBeNull();
    expect(within(section).getAllByRole('button', { name: /^Edit term/ })).toHaveLength(1);
  });

  it.each(['user-ol', 'user-analyst', 'user-dc'])('%s sees no Edit', async (who) => {
    await open(who);
    expect(screen.queryByRole('button', { name: /^Edit term/ })).toBeNull();
  });

  it('has no axe violations while editing (colour contrast off)', async () => {
    const user = userEvent.setup();
    const { container } = await open('user-oc');
    await user.click(screen.getByRole('button', { name: 'Edit term Trips' }));
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  }, 60000);
});
