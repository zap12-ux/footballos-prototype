import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp } from '../shell/harness';

const TOKEN = 'tok-abc_123';
const PATH = `/shared/${TOKEN}`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const PLAN = {
  version: {
    id: 'pv-1', planId: 'gp-1', number: 3, status: 'approved', basedOn: null, createdBy: 'u1', createdAt: '2026-11-01T10:00:00Z',
    approvedBy: 'u2', approvedAt: '2026-11-02T10:00:00Z', override: false, overrideReason: null, supersededAt: null, supersededByVersionId: null, version: 1,
    sections: [
      { key: 'openers', title: 'Opening script', items: [{ id: 'i1', text: 'Open with Trips Right 22 Zone', sourceRecommendationId: null, conceptIds: [], packageIds: [], order: 0 }] },
      { key: 'situations', title: 'Third down', items: [{ id: 'i2', text: 'Smash on 3rd and medium', sourceRecommendationId: null, conceptIds: [], packageIds: [], order: 0 }] },
    ],
  },
  team: { name: 'Hawks', shortName: 'HAW', environmentKind: 'demo' },
  game: { id: 'g1', week: 10, scheduledAt: null, opponentName: 'Lions', location: null },
  unit: 'offense',
  expiresAt: '2030-01-15T18:30:00Z',
};

function stub(handler: () => Response | Promise<Response>) {
  const fn = vi.fn(async (_i: string | URL | Request, _init?: RequestInit) => handler());
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('flow: shared plan page (signed out)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders the plan read-only with an unauthenticated request', async () => {
    const fn = stub(() => json(PLAN));
    renderApp(PATH);
    const h1 = await screen.findByRole('heading', { level: 1, name: /Hawks Offense game plan, version 3/ });
    await waitFor(() => expect(h1).toHaveFocus());
    expect(screen.getByRole('heading', { level: 2, name: 'Opening script' })).toBeInTheDocument();
    expect(screen.getByText('Open with Trips Right 22 Zone')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/This link expires .*2030.*\S+\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(document.querySelector(`a[href*="${TOKEN}"]`)).toBeNull();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(String(fn.mock.calls[0]![0])).toBe(`/api/v1/shared/${TOKEN}`);
    expect(fn.mock.calls[0]![1]?.credentials).toBe('omit');
    expect(document.title).toBe('Offense game plan · FootballOS');
  });

  it.each([
    ['unknown', () => json({ error: { code: 'not_found', message: 'x', details: {} } }, 404), 'This link is not valid. Ask the coach who sent it for a new one.'],
    ['revoked', () => json({ error: { code: 'gone', message: 'x', details: { reason: 'revoked' } } }, 410), 'This link was revoked by the coach. Ask for a new one.'],
    ['expired', () => json({ error: { code: 'gone', message: 'x', details: { reason: 'expired', expiresAt: '2026-01-01T00:00:00Z' } } }, 410), 'This link has expired. Ask for a new one.'],
  ])('shows the %s message', async (_n, handler, message) => {
    stub(handler);
    renderApp(PATH);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('offers a retry after a network error', async () => {
    let fail = true;
    const fn = stub(() => {
      if (fail) throw new TypeError('offline');
      return json(PLAN);
    });
    const user = userEvent.setup();
    renderApp(PATH);
    expect(await screen.findByText(/could not be reached/)).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: /version 3/ })).toBeInTheDocument();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('adds noindex and no-referrer meta tags and removes them on unmount; token never stored or logged', async () => {
    stub(() => json(PLAN));
    const log = vi.spyOn(console, 'log');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { unmount } = renderApp(PATH);
    await screen.findByRole('heading', { level: 1, name: /version 3/ });
    expect(document.querySelector('meta[name="robots"][content="noindex"]')).not.toBeNull();
    expect(document.querySelector('meta[name="referrer"][content="no-referrer"]')).not.toBeNull();
    expect(setItem.mock.calls.flat().join(' ')).not.toContain(TOKEN);
    expect(log).not.toHaveBeenCalled();
    unmount();
    expect(document.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.querySelector('meta[name="referrer"]')).toBeNull();
    log.mockRestore();
    setItem.mockRestore();
  });

  it('has no axe violations (colour contrast off) and headings in order', async () => {
    stub(() => json(PLAN));
    const { container } = renderApp(PATH);
    await screen.findByRole('heading', { level: 1, name: /version 3/ });
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    const levels = Array.from(container.querySelectorAll('h1,h2,h3,h4')).map((h) => Number(h.tagName[1]));
    expect(levels).toEqual([1, 2, 2]);
  });
});
