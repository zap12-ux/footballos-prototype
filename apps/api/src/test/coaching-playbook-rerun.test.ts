import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runWorkerUntilIdle } from '../jobs/worker.js';
import { mediaAssets } from '../db/schema.js';
import fs from 'node:fs';
import { absolutePath } from '../services/storage.js';
import { rerunExtraction, getDocument } from '../services/playbook.js';
import { listAuditByActions } from '../services/teams.js';
import { call, makeTestApp, seedTeamWithStaff, type TestApp } from './helpers.js';
import { PLAYBOOK_TXT, uploadDocument } from './coaching-helpers.js';

let t: TestApp;
let f: Awaited<ReturnType<typeof seedTeamWithStaff>>;
let other: Awaited<ReturnType<typeof seedTeamWithStaff>>;
beforeAll(async () => {
  t = makeTestApp({ PLAYBOOK_REEXTRACT_COOLDOWN_SEC: '0' }); // the cooldown has its own tests (coaching-playbook-cooldown.test.ts)
  f = await seedTeamWithStaff(t, 'Rerun (demo)');
  other = await seedTeamWithStaff(t, 'Rival (demo)');
});
afterAll(() => t.close());

const api = (p: string) => `/api/v1${p}`;

describe('§15.1 playbook re-extraction', () => {
  let docId: string;
  let firstJobId: string;
  let versionId: string;
  let approvedId: string;
  let rejectedTermId: string;

  it('first extraction, then a coach decides one concept and one term', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'install-1.txt', Buffer.from(PLAYBOOK_TXT, 'utf8'), 'offense');
    docId = up.create.body.document.id;
    firstJobId = up.complete.body.jobs[0].id;
    await runWorkerUntilIdle(t.ctx);
    versionId = (await call(t, 'GET', api(`/teams/${f.team.id}/playbook/versions?unit=offense`), undefined, f.oc.cookie)).body.items[0].id;
    const concepts = (await call(t, 'GET', api(`/playbook/versions/${versionId}/concepts`), undefined, f.oc.cookie)).body.items;
    const c = concepts.find((x: any) => x.name === 'Outside Zone Left');
    approvedId = c.id;
    expect((await call(t, 'PATCH', api(`/concepts/${c.id}`), { expectedVersion: c.version, status: 'approved', installed: true }, f.oc.cookie)).status).toBe(200);
    const terms = (await call(t, 'GET', api(`/playbook/versions/${versionId}/terms`), undefined, f.oc.cookie)).body.items;
    const term = terms.find((x: any) => x.term === 'Trips');
    rejectedTermId = term.id;
    expect((await call(t, 'PATCH', api(`/terms/${term.id}`), { expectedVersion: term.version, status: 'rejected' }, f.oc.cookie)).status).toBe(200);
  });

  it('403 for position coach and other-unit coordinator, 404 cross-team, 403 viewer', async () => {
    const url = api(`/playbook/documents/${docId}/re-extract`);
    expect((await call(t, 'POST', url, undefined, f.pc.cookie)).status).toBe(403);
    expect((await call(t, 'POST', url, undefined, f.vw.cookie)).status).toBe(403);
    expect((await call(t, 'POST', url, undefined, other.hc.cookie)).status).toBe(404);
    // A defensive coordinator of the same team is the other unit's coordinator.
    const { seedUser, addStaff, signIn } = await import('./helpers.js');
    const dc = await seedUser(t, 'dc@rerun.test', { mfa: true });
    addStaff(t, f.team.id, dc.user.id, 'coordinator', ['defense']);
    const dcCookie = await signIn(t, dc.user.email, dc.totpSecret);
    expect((await call(t, 'POST', url, undefined, dcCookie)).status).toBe(403);
    expect(listAuditByActions(t.ctx, f.team.id, ['playbook.extraction_rerun']).length).toBe(0);
  });

  it('unit coordinator re-runs: 202 with a new job, a second click is 409, the job returns the document to review', async () => {
    const url = api(`/playbook/documents/${docId}/re-extract`);
    const before = (await call(t, 'GET', api(`/playbook/versions/${versionId}/concepts?status=proposed`), undefined, f.oc.cookie)).body.items;
    const r = await call(t, 'POST', url, undefined, f.oc.cookie);
    expect(r.status).toBe(202);
    expect(r.body.job).toMatchObject({ kind: 'extract_document', status: 'queued' });
    expect(r.body.job.id).not.toBe(firstJobId);
    const mid = await call(t, 'GET', api(`/playbook/documents/${docId}`), undefined, f.oc.cookie);
    expect(mid.body.document.status).toBe('extracting');
    const again = await call(t, 'POST', url, undefined, f.oc.cookie);
    expect(again.status).toBe(409);
    expect(again.body.error.details.reason).toBe('already_running');
    const done = await runWorkerUntilIdle(t.ctx);
    expect(done.map((j) => [j.kind, j.status])).toEqual([['extract_document', 'succeeded']]);
    const detail = await call(t, 'GET', api(`/playbook/documents/${docId}`), undefined, f.oc.cookie);
    expect(detail.body.document.status).toBe('review');
    const audits = listAuditByActions(t.ctx, f.team.id, ['playbook.extraction_rerun']);
    expect(audits.length).toBe(1);
    expect(JSON.stringify(audits[0])).toContain(r.body.job.id);
    expect(JSON.stringify(audits[0])).toContain(docId);

    // Decided rows stay; undecided proposals are replaced, not doubled.
    const all = (await call(t, 'GET', api(`/playbook/versions/${versionId}/concepts`), undefined, f.oc.cookie)).body.items;
    expect(all.find((x: any) => x.id === approvedId)).toMatchObject({ status: 'approved', installed: true, name: 'Outside Zone Left' });
    const proposed = all.filter((x: any) => x.status === 'proposed');
    expect(proposed.length).toBe(detail.body.document.extraction.conceptsProposed);
    expect(proposed.some((p: any) => before.some((b: any) => b.id === p.id))).toBe(false);
    const terms = (await call(t, 'GET', api(`/playbook/versions/${versionId}/terms`), undefined, f.oc.cookie)).body.items;
    expect(terms.find((x: any) => x.id === rejectedTermId)).toMatchObject({ status: 'rejected', term: 'Trips' });
    expect(terms.filter((x: any) => x.status === 'proposed').length).toBe(detail.body.document.extraction.termsProposed);
  });

  it('head coach re-runs too and gets another new job', async () => {
    const r = await call(t, 'POST', api(`/playbook/documents/${docId}/re-extract`), undefined, f.hc.cookie);
    expect(r.status).toBe(202);
    expect(r.body.job.id).not.toBe(firstJobId);
    await runWorkerUntilIdle(t.ctx);
    expect((await call(t, 'GET', api(`/playbook/documents/${docId}`), undefined, f.hc.cookie)).body.document.status).toBe('review');
    expect(listAuditByActions(t.ctx, f.team.id, ['playbook.extraction_rerun']).length).toBe(2);
  });

  it('409 when the document file was deleted', async () => {
    const doc = (await call(t, 'GET', api(`/playbook/documents/${docId}`), undefined, f.hc.cookie)).body.document;
    t.ctx.db.update(mediaAssets).set({ status: 'deleted' }).where(eq(mediaAssets.id, doc.assetId)).run();
    const r = await call(t, 'POST', api(`/playbook/documents/${docId}/re-extract`), undefined, f.hc.cookie);
    expect(r.status).toBe(409);
    expect(r.body.error.details.reason).toBe('deleted');
  });

  it('keeps coach-edited proposals (concept and term) across a re-run without duplicating them', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'edit.txt', Buffer.from(`${PLAYBOOK_TXT}\nEdit marker one`, 'utf8'), 'offense');
    const id = up.create.body.document.id;
    await runWorkerUntilIdle(t.ctx);
    const ver = (await call(t, 'GET', api(`/teams/${f.team.id}/playbook/versions?unit=offense`), undefined, f.oc.cookie)).body.items[0].id;
    const list = async (kind: 'concepts' | 'terms') => (await call(t, 'GET', api(`/playbook/versions/${ver}/${kind}`), undefined, f.oc.cookie)).body.items.filter((x: any) => x.sources[0]?.documentId === id);
    const c = (await list('concepts')).find((x: any) => x.name === 'Trap Right');
    const tm = (await list('terms')).find((x: any) => x.term === 'Gun');
    const ce = await call(t, 'PATCH', api(`/concepts/${c.id}`), { expectedVersion: c.version, description: 'Coach wording' }, f.oc.cookie);
    const te = await call(t, 'PATCH', api(`/terms/${tm.id}`), { expectedVersion: tm.version, definition: 'Coach definition' }, f.oc.cookie);
    expect([ce.status, te.status]).toEqual([200, 200]);
    expect((await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.oc.cookie)).status).toBe(202);
    await runWorkerUntilIdle(t.ctx);
    const concepts = await list('concepts');
    const terms = await list('terms');
    expect(concepts.filter((x: any) => x.name === 'Trap Right')).toHaveLength(1);
    expect(concepts.find((x: any) => x.name === 'Trap Right')).toMatchObject({ id: c.id, description: 'Coach wording', status: 'proposed', version: ce.body.concept.version });
    expect(terms.filter((x: any) => x.term === 'Gun')).toHaveLength(1);
    expect(terms.find((x: any) => x.term === 'Gun')).toMatchObject({ id: tm.id, definition: 'Coach definition', status: 'proposed' });
    expect(concepts.length).toBe(new Set(concepts.map((x: any) => x.name.toLowerCase())).size);
  });

  it('a canceled re-run returns the document to review; a canceled first run with no pages goes to failed', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'cancel.txt', Buffer.from(`${PLAYBOOK_TXT}\nCancel marker`, 'utf8'), 'offense');
    const id = up.create.body.document.id;
    // First run canceled before the worker ran: no pages exist.
    const first = up.complete.body.jobs[0].id;
    expect((await call(t, 'POST', api(`/jobs/${first}/cancel`), undefined, f.hc.cookie)).status).toBe(200);
    let d = (await call(t, 'GET', api(`/playbook/documents/${id}`), undefined, f.hc.cookie)).body.document;
    expect(d.status).toBe('failed');
    expect(d.extraction.note).toBe('Extraction was canceled.');
    // Re-run from failed, let it finish, then cancel a second re-run.
    await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.hc.cookie);
    await runWorkerUntilIdle(t.ctx);
    expect((await call(t, 'GET', api(`/playbook/documents/${id}`), undefined, f.hc.cookie)).body.document.status).toBe('review');
    const r = await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.hc.cookie);
    expect(r.status).toBe(202);
    expect((await call(t, 'POST', api(`/jobs/${r.body.job.id}/cancel`), undefined, f.hc.cookie)).status).toBe(200);
    d = (await call(t, 'GET', api(`/playbook/documents/${id}`), undefined, f.hc.cookie)).body.document;
    expect(d.status).toBe('review');
  });

  it('a zero-proposal re-run clears old unedited proposals', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'zero.txt', Buffer.from(`${PLAYBOOK_TXT}\nZero marker`, 'utf8'), 'offense');
    const id = up.create.body.document.id;
    await runWorkerUntilIdle(t.ctx);
    const ver = (await call(t, 'GET', api(`/teams/${f.team.id}/playbook/versions?unit=offense`), undefined, f.oc.cookie)).body.items[0].id;
    const mine = async () => (await call(t, 'GET', api(`/playbook/versions/${ver}/concepts?status=proposed`), undefined, f.oc.cookie)).body.items.filter((x: any) => x.sources[0]?.documentId === id);
    expect((await mine()).length).toBeGreaterThan(0);
    const doc = getDocument(t.ctx, id)!;
    const asset = t.ctx.db.select().from(mediaAssets).where(eq(mediaAssets.id, doc.assetId)).get()!;
    fs.writeFileSync(absolutePath(t.ctx.config, asset.storageKey), 'just some ordinary words here', 'utf8');
    expect((await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.oc.cookie)).status).toBe(202);
    await runWorkerUntilIdle(t.ctx);
    expect(await mine()).toHaveLength(0);
    const termsLeft = (await call(t, 'GET', api(`/playbook/versions/${ver}/terms?status=proposed`), undefined, f.oc.cookie)).body.items.filter((x: any) => x.sources[0]?.documentId === id);
    expect(termsLeft).toHaveLength(0);
  });

  it('the claim is atomic: sequential POSTs and direct service double-calls yield exactly one job', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'claim.txt', Buffer.from(`${PLAYBOOK_TXT}\nClaim marker`, 'utf8'), 'offense');
    const id = up.create.body.document.id;
    await runWorkerUntilIdle(t.ctx);
    const doc = getDocument(t.ctx, id)!;
    const results = await Promise.allSettled([rerunExtraction(t.ctx, f.oc.user.id, doc), rerunExtraction(t.ctx, f.oc.user.id, doc)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason.details?.reason ?? rejected.reason.body?.error?.details?.reason).toBe('already_running');
    expect((await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.oc.cookie)).status).toBe(409);
    expect(listAuditByActions(t.ctx, f.team.id, ['playbook.extraction_rerun']).filter((a: any) => JSON.stringify(a).includes(id))).toHaveLength(1);
    await runWorkerUntilIdle(t.ctx);
  });

  it('decided concepts and terms get no proposed twin after a re-run, and totals equal a fresh extraction', async () => {
    const up = await uploadDocument(t, f.oc.cookie, f.team.id, 'twins.txt', Buffer.from(`${PLAYBOOK_TXT}\nTwins marker`, 'utf8'), 'offense');
    const id = up.create.body.document.id;
    await runWorkerUntilIdle(t.ctx);
    const ver = (await call(t, 'GET', api(`/teams/${f.team.id}/playbook/versions?unit=offense`), undefined, f.oc.cookie)).body.items[0].id;
    const list = async (kind: 'concepts' | 'terms') => (await call(t, 'GET', api(`/playbook/versions/${ver}/${kind}`), undefined, f.oc.cookie)).body.items.filter((x: any) => x.sources[0]?.documentId === id);
    const c0 = await list('concepts');
    const t0 = await list('terms');
    const ac = c0.find((x: any) => x.name === 'Outside Zone Left');
    const rc = c0.find((x: any) => x.name === 'Trap Right');
    const at = t0.find((x: any) => x.term === 'Trips');
    const rt = t0.find((x: any) => x.term === 'Gun');
    expect((await call(t, 'PATCH', api(`/concepts/${ac.id}`), { expectedVersion: ac.version, status: 'approved' }, f.oc.cookie)).status).toBe(200);
    expect((await call(t, 'PATCH', api(`/concepts/${rc.id}`), { expectedVersion: rc.version, status: 'rejected' }, f.oc.cookie)).status).toBe(200);
    expect((await call(t, 'PATCH', api(`/terms/${at.id}`), { expectedVersion: at.version, status: 'approved' }, f.oc.cookie)).status).toBe(200);
    expect((await call(t, 'PATCH', api(`/terms/${rt.id}`), { expectedVersion: rt.version, status: 'rejected' }, f.oc.cookie)).status).toBe(200);
    expect((await call(t, 'POST', api(`/playbook/documents/${id}/re-extract`), undefined, f.oc.cookie)).status).toBe(202);
    await runWorkerUntilIdle(t.ctx);
    const c1 = await list('concepts');
    const t1 = await list('terms');
    for (const [rows, key, name, status] of [[c1, 'name', ac.name, 'approved'], [c1, 'name', rc.name, 'rejected'], [t1, 'term', at.term, 'approved'], [t1, 'term', rt.term, 'rejected']] as const) {
      const same = rows.filter((x: any) => x[key].toLowerCase() === name.toLowerCase());
      expect(same).toHaveLength(1);
      expect(same[0].status).toBe(status);
    }
    expect(c1).toHaveLength(c0.length);
    expect(t1).toHaveLength(t0.length);
  });
});
