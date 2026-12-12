import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp } from '../shell/harness';
import type { ShareLink } from '../../api/contracts';

const PLANS = '/app/plans?unit=offense&game=game-w10';
const HOUR = 3_600_000;

function link(id: string, over: Partial<ShareLink> = {}): ShareLink {
  return { id, teamId: 'team-hawks', targetType: 'plan_version', targetId: 'pv-off-1', tokenHash: `hash-${id}`, expiresAt: new Date(Date.now() + 24 * HOUR).toISOString(), createdBy: 'user-oc', revokedAt: null, label: null, ...over } as ShareLink;
}

/** Stateful stand-in for the three share routes; records every call. */
function fakeShareServer(initial: ShareLink[] = [], opts: { notApproved?: boolean; forbidRevoke?: boolean } = {}) {
  const links = [...initial];
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (method === 'POST' && url.endsWith('/share')) {
      if (opts.notApproved) return json({ error: { code: 'conflict', message: 'Only an approved plan version can be shared', details: { reason: 'not_approved' } } }, 409);
      const body = JSON.parse(String(init?.body)) as { expiresInHours: number; label?: string };
      const l = link(`new-${links.length + 1}`, { expiresAt: new Date(Date.now() + body.expiresInHours * HOUR).toISOString(), createdBy: 'user-head', label: body.label ?? null });
      links.push(l);
      return json({ link: l, url: `https://share.example.test/s/secret-token-${links.length}`, token: `secret-token-${links.length}` }, 201);
    }
    if (method === 'GET' && url.endsWith('/share-links')) return json({ items: links });
    if (method === 'DELETE' && opts.forbidRevoke) return json({ error: { code: 'forbidden', message: 'Only the creator or the head coach revokes a share link', details: {} } }, 403);
    if (method === 'DELETE') {
      const l = links.find((x) => url.endsWith(`/share-links/${x.id}`));
      if (l) l.revokedAt = new Date().toISOString();
      return new Response(null, { status: 204 });
    }
    return json({ error: { code: 'not_found', message: 'nope', details: {} } }, 404);
  });
  return { fn, links, calls };
}

async function openApproved(user: ReturnType<typeof userEvent.setup>, who: string) {
  const utils = renderApp(PLANS, { signedInAs: who });
  const select = await screen.findByRole('combobox', { name: /Version/ });
  await user.selectOptions(select, 'pv-off-1');
  return utils;
}

describe('flow: plan sharing (HC-02)', () => {
  let server: ReturnType<typeof fakeShareServer>;
  beforeEach(() => {
    server = fakeShareServer([link('l-active'), link('l-expired', { expiresAt: new Date(Date.now() - HOUR).toISOString() }), link('l-revoked', { revokedAt: new Date(Date.now() - 2 * HOUR).toISOString() })]);
    vi.stubGlobal('fetch', server.fn);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('creating a link shows the URL once, with the notice, and it is gone after a reload', async () => {
    const user = userEvent.setup();
    const first = await openApproved(user, 'user-oc');
    await screen.findByRole('heading', { level: 2, name: 'Share this approved plan' });
    expect(screen.getByRole('combobox', { name: /expires/i })).toHaveValue('72');
    await user.click(screen.getByRole('button', { name: 'Create link' }));
    const input = (await screen.findByLabelText('Share link')) as HTMLInputElement;
    expect(input).toHaveAttribute('readonly');
    expect(input.value).toBe('https://share.example.test/s/secret-token-4');
    expect(screen.getByText('This link is shown once. Copy it now.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('share-status')).toHaveTextContent(/Link created/));
    first.unmount();

    const user2 = userEvent.setup();
    await openApproved(user2, 'user-oc');
    await screen.findByRole('heading', { level: 2, name: 'Share this approved plan' });
    expect(screen.queryByLabelText('Share link')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('secret-token');
  });

  it('a recipient label is sent with the create, shown as the first column, and named in the revoke confirmation', async () => {
    const user = userEvent.setup();
    await openApproved(user, 'user-head');
    await screen.findByRole('heading', { level: 2, name: 'Share this approved plan' });
    await user.type(screen.getByRole('textbox', { name: 'Who is this for?' }), 'Varsity OC');
    await user.click(screen.getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(screen.getByTestId('share-status')).toHaveTextContent(/Link created/));
    const createCall = server.fn.mock.calls.find(([input, init]) => String(input).endsWith('/share') && init?.method === 'POST');
    expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({ expiresInHours: 72, label: 'Varsity OC' });
    expect(screen.getByRole('textbox', { name: 'Who is this for?' })).toHaveValue('');

    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader');
    expect(headers[0]).toHaveTextContent('Recipient');
    const row = within(table).getAllByRole('row').find((r) => within(r).queryByText('Varsity OC'));
    expect(row).toBeDefined();
    expect(within(row!).getAllByRole('cell')[0]).toHaveTextContent('Varsity OC');
    await user.click(within(row!).getByRole('button', { name: 'Revoke' }));
    expect(within(row!).getByText('Revoke the link for Varsity OC?')).toBeInTheDocument();
  });

  it('lists Active, Expired and Revoked links with Revoke only on the active one', async () => {
    const user = userEvent.setup();
    await openApproved(user, 'user-head');
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent(/Active/);
    expect(rows[1]).toHaveTextContent(/Expired/);
    expect(rows[2]).toHaveTextContent(/Revoked/);
    expect(within(table).getAllByRole('button', { name: /Revoke/ })).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Created by Marcus Ellery');
  });

  it('revoking needs a second click and then flips the status, announces it, and keeps focus on the section', async () => {
    const user = userEvent.setup();
    await openApproved(user, 'user-head');
    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    expect(server.calls.some((c) => c.startsWith('DELETE'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(within(screen.getByRole('table')).getAllByText(/^Revoked/)).toHaveLength(2));
    expect(server.calls.filter((c) => c.startsWith('DELETE'))).toEqual(['DELETE /api/v1/share-links/l-active']);
    expect(within(screen.getByRole('table')).queryByRole('button', { name: /Revoke/ })).not.toBeInTheDocument();
    expect(screen.getByTestId('share-status')).toHaveTextContent(/Link revoked/);
    expect(screen.getByRole('heading', { level: 3, name: 'Links for this version' })).toHaveFocus();
  });

  it('shows an empty state, and says in words that only approved versions can be shared', async () => {
    server = fakeShareServer([], { notApproved: true });
    vi.stubGlobal('fetch', server.fn);
    const user = userEvent.setup();
    await openApproved(user, 'user-oc');
    expect(await screen.findByText('No links yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(/Only an approved plan version can be shared/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Share link')).not.toBeInTheDocument();
  });

  it('is absent on a draft version and for a position coach', async () => {
    const user = userEvent.setup();
    const oc = renderApp(PLANS, { signedInAs: 'user-oc' });
    await screen.findByRole('combobox', { name: /Version/ });
    expect(screen.queryByRole('heading', { name: 'Share this approved plan' })).not.toBeInTheDocument();
    oc.unmount();

    await openApproved(user, 'user-ol');
    await screen.findByText(/Approved .* by Marcus Ellery/);
    expect(screen.queryByRole('heading', { name: 'Share this approved plan' })).not.toBeInTheDocument();
    expect(server.fn).not.toHaveBeenCalled();
  });

  it('has no axe violations (colour contrast off) and a sensible heading order', async () => {
    const user = userEvent.setup();
    const { container } = await openApproved(user, 'user-head');
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Create link' }));
    await screen.findByLabelText('Share link');
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    const panel = screen.getByTestId('share-panel');
    const levels = within(panel).getAllByRole('heading').map((h) => Number(h.tagName[1]));
    expect(levels).toEqual([2, 3]);
    const all = Array.from(container.querySelectorAll('h1,h2,h3,h4')).map((h) => Number(h.tagName[1]));
    all.forEach((l, i) => i > 0 && expect(l - all[i - 1]).toBeLessThanOrEqual(1));
  }, 60000);

  it('a revoke the server refuses (not the creator, not the head coach) says so in plain words and changes nothing', async () => {
    server = fakeShareServer([link('l-active')], { forbidRevoke: true });
    vi.stubGlobal('fetch', server.fn);
    const user = userEvent.setup();
    await openApproved(user, 'user-oc');
    await screen.findByRole('heading', { level: 2, name: 'Share this approved plan' });
    await user.click(await screen.findByRole('button', { name: 'Revoke' }));
    await user.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    expect(await screen.findByText(/Only the person who created the link or the head coach can revoke it\./)).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });
});
