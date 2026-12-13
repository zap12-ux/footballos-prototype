// Seed for the UI viewport sweep: fills the throwaway workspace through the public API so pages render
// with content. Anonymized fixtures only (fixtures/media/clips, fixtures/documents, and the coach labels in
// packages/ai/test/fixtures/hudl). Needs no model: labels are entered the way a coach does, by hand.
// Creates: a season, an opponent and a game; a staff set (coordinator, position coach, analyst); one film
// asset processed by the real ffmpeg worker with four coach-labeled plays; one approved offense plan; one
// playbook document. Credentials for the extra staff are random and live in memory only.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { client, putChunks, sleep, DEFAULT_CONTEXT } from './b6-lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const must = (r, what, ok = [200, 201, 202]) => {
  if (!ok.includes(r.status)) throw new Error(`seed: ${what} failed ${r.status} ${String(JSON.stringify(r.body?.error ?? r.body)).slice(0, 300)}`);
  return r.body;
};

/** Anonymized coach labels for the first `n` offense plays in the Hudl-derived fixture. */
function fixtureLabels(n) {
  const rows = fs.readFileSync(path.join(root, 'packages', 'ai', 'test', 'fixtures', 'hudl', 'coach.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const bySeg = new Map();
  for (const r of rows) (bySeg.get(r.segmentId) ?? bySeg.set(r.segmentId, {}).get(r.segmentId))[r.key] = r.value;
  return [...bySeg.values()].filter((v) => v.unit === 'offense').slice(0, n);
}

/** `cookieHeader` is the head coach's signed-in cookie string ("a=b; c=d"). Returns ids for the sweep. */
export async function seedWorkspace({ cookieHeader, log = console.log }) {
  const hc = client();
  for (const part of cookieHeader.split('; ')) { const i = part.indexOf('='); hc.jar.set(part.slice(0, i), part.slice(i + 1)); }
  const req = (m, p, body) => hc.req(m, p, body === undefined ? {} : { body });
  const me = must(await req('GET', '/auth/me'), 'me');
  const teamId = me.memberships[0].teamId;

  // Schedule: season, opponent, game
  const season = must(await req('POST', `/teams/${teamId}/seasons`, { label: '2026', startsOn: '2026-08-01', endsOn: '2026-12-31', isCurrent: true }), 'season');
  const seasonId = (season.season ?? season).id;
  const opp = must(await req('POST', `/teams/${teamId}/opponents`, { name: 'Riverside Example', shortName: 'RIV', notes: 'Sweep fixture opponent.' }), 'opponent');
  const opponentId = (opp.opponent ?? opp).id;
  const g = must(await req('POST', `/teams/${teamId}/seasons/${seasonId}/games`, { week: 3, kind: 'regular', opponentId, location: 'home', scheduledAt: '2026-09-18T23:00:00.000Z', notes: '' }), 'game');
  const gameId = (g.game ?? g).id;

  // Staff set: invite and accept (random passwords, never printed)
  const staff = [['coordinator', 'offense', 'Sweep Coordinator'], ['position_coach', 'offense', 'Sweep Position Coach'], ['analyst', null, 'Sweep Analyst']];
  for (const [role, unit, name] of staff) {
    const inv = must(await req('POST', `/teams/${teamId}/invites`, { email: `${role.replace('_', '.')}.sweep@example.test`, role, unit }), `invite ${role}`);
    const c2 = client();
    must(await c2.req('POST', `/auth/invites/${inv.token ?? inv.invite?.token}/accept`, { body: { displayName: name, password: randomBytes(18).toString('base64url') } }), `accept ${role}`);
  }

  // Film: upload one fixture clip; the real worker (bundled ffmpeg) validates, proxies and segments it.
  const clip = fs.readFileSync(path.join(root, 'fixtures', 'media', 'clips', 'play-1.mp4'));
  const create = must(await req('POST', `/games/${gameId}/uploads`, { filename: 'play-1.mp4', byteSize: clip.length, mimeType: 'video/mp4', sha256: createHash('sha256').update(clip).digest('hex'), context: { ...DEFAULT_CONTEXT, analyzedTeam: 'us', teamCues: 'anonymized fixture clip' } }), 'film upload');
  const assetId = create.asset.id;
  const sent = await putChunks(hc, create.upload.id, clip, 1024 * 1024);
  if (sent.receivedBytes !== clip.length) throw new Error('seed: film upload incomplete ' + sent.last?.status);
  must(await req('POST', `/uploads/${create.upload.id}/complete`, {}), 'film complete');
  let asset;
  for (let i = 0; i < 240; i++) {
    asset = must(await req('GET', `/assets/${assetId}`), 'asset').asset ?? null;
    if (asset && ['ready', 'failed', 'rejected'].includes(asset.status)) break;
    await sleep(500);
  }
  if (asset?.status !== 'ready') throw new Error(`seed: film asset not ready (status ${asset?.status}); is the ffmpeg worker running?`);

  // Plays: use the proposed ones the segment job found; top up with coach-created plays to four.
  const live = async () => (must(await req('GET', `/assets/${assetId}/segments`), 'segments').items ?? []).filter((s) => s.reviewStatus !== 'rejected');
  let segs = await live();
  const dur = asset.durationSec ?? 6;
  for (let i = 0; segs.length < 4 && i < 8; i++) {
    const slot = dur / 8;
    const r = await req('POST', `/assets/${assetId}/segments`, { startSec: Math.round(i * slot * 100) / 100, endSec: Math.round((i * slot + slot * 0.9) * 100) / 100 });
    if (r.status === 201 || r.status === 200) segs = await live();
  }
  segs = segs.slice(0, 4);
  if (segs.length < 3) throw new Error(`seed: only ${segs.length} plays could be created`);
  const labelsNow = must(await req('GET', `/assets/${assetId}/labels`), 'labels').items;
  const wanted = fixtureLabels(segs.length);
  let labeled = 0;
  for (const [i, seg] of segs.entries()) {
    for (const l of labelsNow.filter((x) => x.segmentId === seg.id)) {
      const value = wanted[i][l.key];
      if (value === null || value === undefined) continue;
      must(await req('PATCH', `/labels/${l.id}`, { accepted: { value: String(value), status: 'accepted' }, reason: 'sweep fixture', expectedVersion: l.version }), `label ${l.key}`);
      labeled++;
    }
  }

  // Plan: one approved offense plan (head coach approves with an override reason)
  const plan = must(await req('GET', `/games/${gameId}/plans/offense`), 'plan');
  const v = plan.current;
  const sections = v.sections.map((s) => (s.key === 'objectives' ? { ...s, items: [{ id: crypto.randomUUID(), text: 'Establish the run on first down; keep the call sheet short.', sourceRecommendationId: null, conceptIds: [], packageIds: [], order: 0 }] } : s));
  const patched = must(await req('PATCH', `/plan-versions/${v.id}`, { sections, expectedVersion: v.version }), 'plan patch').version;
  must(await req('POST', `/plan-versions/${patched.id}/submit`, {}), 'plan submit');
  must(await req('POST', `/plan-versions/${patched.id}/approve`, { overrideReason: 'Sweep fixture approval.' }), 'plan approve');

  // Playbook: one document (anonymized demo playbook PDF)
  const pdf = fs.readFileSync(path.join(root, 'fixtures', 'documents', 'demo-playbook.pdf'));
  const doc = must(await req('POST', `/teams/${teamId}/playbook/documents`, { filename: 'demo-playbook.pdf', byteSize: pdf.length, mimeType: 'application/pdf', unit: 'offense', title: 'Demo playbook' }), 'playbook document');
  const sentDoc = await putChunks(hc, doc.upload.id, pdf, 1024 * 1024);
  if (sentDoc.receivedBytes !== pdf.length) throw new Error('seed: playbook upload incomplete ' + sentDoc.last?.status);
  must(await req('POST', `/uploads/${doc.upload.id}/complete`, {}), 'playbook complete');

  log(`seeded: team ${teamId}, game ${gameId}, film ${assetId} (${segs.length} plays, ${labeled} coach labels), 1 approved plan, 1 playbook document, ${staff.length} extra staff`);
  return { teamId, gameId, assetId };
}
