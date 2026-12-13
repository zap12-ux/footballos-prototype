import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWorkerUntilIdle } from '../jobs/worker.js';
import { stablePageId } from '../services/playbook.js';
import { call, makeTestApp, seedTeamWithStaff, type TestApp } from './helpers.js';
import { PLAYBOOK_TXT, uploadDocument } from './coaching-helpers.js';

let t: TestApp;
let f: Awaited<ReturnType<typeof seedTeamWithStaff>>;
beforeAll(async () => {
  t = makeTestApp(); // default cooldown: 60 s
  f = await seedTeamWithStaff(t, 'Cooldown (demo)');
});
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;

describe('stablePageId', () => {
  it('rejects a document id that is not a UUID', () => {
    expect(() => stablePageId('not-a-uuid', 1)).toThrow(/not a UUID/);
    expect(() => stablePageId('zz'.repeat(16), 1)).toThrow();
    expect(stablePageId('0b6f2d9c-4f6e-4b53-9c2a-1d2e3f405162', 1)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('playbook re-extraction: stable page ids and cooldown (backlog 18)', () => {
  let docId: string;
  let versionId: string;
  let pagesBefore: { id: string; pageNumber: number }[];
  let decidedId: string;
  let decidedSources: unknown;

  const detail = async () => (await call(t, 'GET', api(`/playbook/documents/${docId}`), undefined, f.oc.cookie)).body;
  const rerun = () => call(t, 'POST', api(`/playbook/documents/${docId}/re-extract`), undefined, f.oc.cookie);

  it('first run stores pages under derived ids; a coach approves one concept', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'cooldown.txt', Buffer.from(PLAYBOOK_TXT, 'utf8'), 'offense');
    docId = up.create.body.document.id;
    await runWorkerUntilIdle(t.ctx);
    pagesBefore = (await detail()).pages.map((p: any) => ({ id: p.id, pageNumber: p.pageNumber }));
    expect(pagesBefore.length).toBeGreaterThan(0);
    for (const p of pagesBefore) expect(p.id).toBe(stablePageId(docId, p.pageNumber));
    versionId = (await call(t, 'GET', api(`/teams/${f.team.id}/playbook/versions?unit=offense`), undefined, f.oc.cookie)).body.items[0].id;
    const c = (await call(t, 'GET', api(`/playbook/versions/${versionId}/concepts`), undefined, f.oc.cookie)).body.items[0];
    const r = await call(t, 'PATCH', api(`/concepts/${c.id}`), { expectedVersion: c.version, status: 'approved', installed: true }, f.oc.cookie);
    expect(r.status).toBe(200);
    decidedId = c.id;
    decidedSources = c.sources;
  });

  it('429 with a plain message and retryAfterSec inside the cooldown, 403 still applies first', async () => {
    t.clock.advanceMs(61_000); // the first run was never a re-run, so the cooldown starts with the first re-extract
    expect((await rerun()).status).toBe(202);
    await runWorkerUntilIdle(t.ctx);
    t.clock.advanceMs(20_000);
    const r = await rerun();
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('rate_limited');
    expect(r.body.error.details.retryAfterSec).toBe(40);
    expect(r.body.error.message).toMatch(/wait/i);
    expect((await call(t, 'POST', api(`/playbook/documents/${docId}/re-extract`), undefined, f.pc.cookie)).status).toBe(403);
  });

  it('page ids and decided proposals are unchanged after the re-run', async () => {
    const after = (await detail()).pages.map((p: any) => ({ id: p.id, pageNumber: p.pageNumber }));
    expect(after).toEqual(pagesBefore);
    const c = (await call(t, 'GET', api(`/playbook/versions/${versionId}/concepts`), undefined, f.oc.cookie)).body.items.find((x: any) => x.id === decidedId);
    expect(c).toMatchObject({ status: 'approved', installed: true });
    expect(c.sources).toEqual(decidedSources);
    for (const s of c.sources as { pageNumber: number }[]) expect(after.some((p: any) => p.pageNumber === s.pageNumber)).toBe(true);
  });

  it('succeeds once the cooldown has passed, and ids stay stable across the second re-run', async () => {
    t.clock.advanceMs(40_000);
    expect((await rerun()).status).toBe(202);
    await runWorkerUntilIdle(t.ctx);
    expect((await detail()).pages.map((p: any) => ({ id: p.id, pageNumber: p.pageNumber }))).toEqual(pagesBefore);
  });

  it('the cooldown is per document: another document is not blocked', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'other.txt', Buffer.from(`${PLAYBOOK_TXT}\nCooldown marker`, 'utf8'), 'offense');
    await runWorkerUntilIdle(t.ctx);
    const r = await call(t, 'POST', api(`/playbook/documents/${up.create.body.document.id}/re-extract`), undefined, f.oc.cookie);
    expect(r.status).toBe(202);
  });
});
