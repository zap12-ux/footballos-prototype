import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { call, makeTestApp, seedTeamWithStaff, type TestApp } from './helpers.js';
import { FIXTURE_CLIPS, seedGame, uploadFile } from './media-helpers.js';
import { auditEvents, mediaAssets } from '../db/schema.js';

let t: TestApp;
let alpha: Awaited<ReturnType<typeof seedTeamWithStaff>>;
let beta: Awaited<ReturnType<typeof seedTeamWithStaff>>;
let segId: string;
let otherSegId: string;
const url = (id: string) => `/api/v1/segments/${id}/comments`;

beforeAll(async () => {
  t = makeTestApp({ UPLOAD_CHUNK_BYTES: String(2_000_000) });
  alpha = await seedTeamWithStaff(t, 'Alpha (demo)');
  beta = await seedTeamWithStaff(t, 'Beta (demo)');
  const game = await seedGame(t, alpha.hc.cookie, alpha.team.id, alpha.season.id);
  const r = await uploadFile(t, alpha.oc.cookie, game.gameId, FIXTURE_CLIPS[0]!, { chunkSize: 2_000_000 });
  const assetId = r.complete.body.asset.id;
  t.ctx.db.update(mediaAssets).set({ status: 'validated', durationSec: 6.374, fps: 29.97 }).where(eq(mediaAssets.id, assetId)).run();
  for (const j of r.complete.body.jobs) await t.ctx.runner.requestCancel(j.id);
  const seg = await call(t, 'POST', `/api/v1/assets/${assetId}/segments`, { startSec: 0, endSec: 2 }, alpha.pc.cookie);
  expect(seg.status).toBe(201);
  segId = seg.body.segment.id;
  const seg2 = await call(t, 'POST', `/api/v1/assets/${assetId}/segments`, { startSec: 3, endSec: 5 }, alpha.pc.cookie);
  expect(seg2.status).toBe(201);
  otherSegId = seg2.body.segment.id;
});
afterAll(() => t.close());

describe('play comments', () => {
  it('creates a root, replies once, rejects nested replies and foreign parents', async () => {
    const root = await call(t, 'POST', url(segId), { body: '  Safety rotated late  ' }, alpha.oc.cookie);
    expect(root.status).toBe(201);
    expect(root.body.comment).toMatchObject({ segmentId: segId, parentId: null, body: 'Safety rotated late', resolvedAt: null, editedAt: null });
    expect(root.body.comment.authorName).toBeTruthy();
    const rootId = root.body.comment.id;

    const reply = await call(t, 'POST', url(segId), { body: 'Agree, rep it Monday', parentId: rootId }, alpha.vw.cookie);
    expect(reply.status).toBe(201);
    expect(reply.body.comment.parentId).toBe(rootId);

    const nested = await call(t, 'POST', url(segId), { body: 'deeper', parentId: reply.body.comment.id }, alpha.oc.cookie);
    expect(nested.status).toBe(400);
    const missing = await call(t, 'POST', url(segId), { body: 'x', parentId: crypto.randomUUID() }, alpha.oc.cookie);
    expect(missing.status).toBe(400);
    // A real root that belongs to a different play on the same team is not a valid parent.
    const elsewhere = (await call(t, 'POST', url(otherSegId), { body: 'other play' }, alpha.oc.cookie)).body.comment;
    expect((await call(t, 'POST', url(segId), { body: 'x', parentId: elsewhere.id }, alpha.oc.cookie)).status).toBe(400);
    expect((await call(t, 'POST', url(segId), { body: '   ' }, alpha.oc.cookie)).status).toBe(400);

    const list = await call(t, 'GET', url(segId), undefined, alpha.an.cookie);
    expect(list.status).toBe(200);
    expect(list.body.items.map((c: any) => c.id)).toEqual([rootId, reply.body.comment.id]);
  });

  it('resolves and reopens a thread root, never a reply, and audits each step', async () => {
    const root = (await call(t, 'POST', url(segId), { body: 'Check the alignment' }, alpha.pc.cookie)).body.comment;
    const reply = (await call(t, 'POST', url(segId), { body: 'Done', parentId: root.id }, alpha.hc.cookie)).body.comment;

    const res = await call(t, 'POST', `/api/v1/play-comments/${root.id}/resolve`, undefined, alpha.hc.cookie);
    expect(res.status).toBe(200);
    expect(res.body.comment.resolvedAt).toBeTruthy();
    expect((await call(t, 'POST', `/api/v1/play-comments/${reply.id}/resolve`, undefined, alpha.hc.cookie)).status).toBe(400);
    expect((await call(t, 'POST', `/api/v1/play-comments/${reply.id}/reopen`, undefined, alpha.hc.cookie)).status).toBe(400);

    const reopened = await call(t, 'POST', `/api/v1/play-comments/${root.id}/reopen`, undefined, alpha.vw.cookie);
    expect(reopened.status).toBe(200);
    expect(reopened.body.comment.resolvedAt).toBeNull();

    const actions = t.ctx.db.select().from(auditEvents).all().map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['play.comment_created', 'play.comment_resolved', 'play.comment_reopened']));
  });

  it('is team-scoped (404) and requires a session (401)', async () => {
    const root = (await call(t, 'POST', url(segId), { body: 'private' }, alpha.oc.cookie)).body.comment;
    expect((await call(t, 'GET', url(segId), undefined, beta.hc.cookie)).status).toBe(404);
    expect((await call(t, 'POST', url(segId), { body: 'x' }, beta.hc.cookie)).status).toBe(404);
    expect((await call(t, 'POST', `/api/v1/play-comments/${root.id}/resolve`, undefined, beta.hc.cookie)).status).toBe(404);
    expect((await call(t, 'POST', `/api/v1/play-comments/${root.id}/reopen`, undefined, beta.hc.cookie)).status).toBe(404);
    expect((await call(t, 'GET', url(segId))).status).toBe(401);
    expect((await call(t, 'POST', url(segId), { body: 'x' })).status).toBe(401);
    expect((await call(t, 'POST', `/api/v1/play-comments/${root.id}/resolve`)).status).toBe(401);
  });
});
