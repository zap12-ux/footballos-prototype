import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeContext } from '../src/context.mjs';
import * as efficiency from '../src/checks/efficiency.mjs';
import * as budgets from '../src/checks/budgets.mjs';
import { latestMetrics } from '../src/coverage.mjs';
import { validateFinding } from '../src/ledger.mjs';
import { parseTestOutput } from '../src/parse-test-output.mjs';
import { backlogOrder, trendCell } from '../src/report.mjs';
import { priorityScore } from '../src/util.mjs';
import { tempRepo } from './helpers.mjs';

// Shapes copied from real `npm test --workspaces` output.
const OUT = `
> @footballos/api@0.1.0 pretest
> npm run deps:build

> @footballos/api@0.1.0 test
> vitest run

 Test Files  12 passed (12)
      Tests  111 passed (111)
   Duration  33.85s (transform 2.33s, setup 0ms, collect 75.50s, tests 110.31s)

> @footballos/web@0.1.0 test
> vitest run

 Test Files  1 failed | 36 passed (37)
      Tests  2 failed | 218 passed (220)
   Duration  1m 16.2s (transform 1.98s)

> @footballos/ai@0.1.0 pretest
> npm run contracts:build

> @footballos/contracts@0.1.0 test
> vitest run

      Tests  85 passed (85)
   Duration  970ms (transform 173ms)

> @footballos/qc-agent@0.1.0 test
> node --test test/*.test.mjs

ℹ tests 14
ℹ duration_ms 1896.210886
`;

test('parseTestOutput ignores ANSI color codes', () => {
  const colored = '\x1b[1m> @footballos/ops@0.1.0 test\x1b[22m'.replace(/\x1b\[\d+m/g, '') + '\n\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m8 passed\x1b[39m\x1b[22m\x1b[90m (8)\x1b[39m\n   Duration  2.41s\n';
  assert.deepEqual(parseTestOutput(colored), { ops: { tests: 8, seconds: 2.41 } });
});

test('parseTestOutput reads vitest and node:test summaries per workspace', () => {
  const r = parseTestOutput(OUT);
  assert.deepEqual(r.api, { tests: 111, seconds: 33.85 });
  assert.equal(r.web.tests, 220, 'failed tests count toward the total');
  assert.equal(Math.round(r.web.seconds * 10) / 10, 76.2, 'minutes are handled');
  assert.deepEqual(r.contracts, { tests: 85, seconds: 0.97 }, 'ms durations are converted');
  assert.deepEqual(r['qc-agent'], { tests: 14, seconds: 1.896210886 });
  assert.equal(r.ai, undefined, 'a pretest header is not a suite and must not be guessed');
});

const SCHEMA = `export const things = sqliteTable('things', {
  id: text('id').primaryKey(),
  teamId: text('team_id').notNull(),
  ownerId: text('owner_id').notNull(),
  slug: text('slug').notNull().unique(),
}, (t) => [index('things_team_idx').on(t.teamId)]);
`;

test('unindexed-filter: flags a filter with no indexed leading column; accepts id, unique, and indexed filters', async () => {
  const root = tempRepo({
    'apps/api/src/db/schema.ts': SCHEMA,
    'apps/api/src/services/s.ts': [
      'db.select().from(things).where(eq(things.id, x));',
      'db.select().from(things).where(eq(things.slug, x));',
      'db.select().from(things).where(and(eq(things.teamId, a), eq(things.ownerId, b)));',
      'db.select().from(things).where(eq(things.ownerId, b));',
    ].join('\n'),
  });
  const res = await efficiency.run(makeContext(root));
  const hits = res.findings.filter((f) => f.rule === 'eff/unindexed-filter');
  assert.equal(hits.length, 1);
  assert.match(hits[0].title, /things is filtered by ownerId/);
  assert.equal(hits[0].line, 4);
  assert.equal(res.metrics['db.where_clauses_checked'], 4);
});

test('unindexed-filter: composite index only helps its leading column', async () => {
  const schema = SCHEMA.replace("index('things_team_idx').on(t.teamId)", "index('things_pair_idx').on(t.teamId, t.ownerId)");
  const root = tempRepo({ 'apps/api/src/db/schema.ts': schema, 'apps/api/src/services/s.ts': 'db.select().from(things).where(eq(things.ownerId, b));\n' });
  const res = await efficiency.run(makeContext(root));
  assert.equal(res.findings.filter((f) => f.rule === 'eff/unindexed-filter').length, 1);
});

test('unindexed-filter: missing schema is skipped (unknown), not clean', async () => {
  const res = await efficiency.run(makeContext(tempRepo({ 'apps/api/src/services/s.ts': 'x;\n' })));
  assert.match(res.skipped['eff/unindexed-filter'], /not found/);
});

const ctxWith = (metrics) => ({ runId: 'run-now', metrics: new Map(Object.entries(metrics).map(([k, v]) => [k, { value: v, run_id: v.run ?? 'run-now' }])) });

test('budgets: over-limit metrics become findings; unmeasured required budgets make the rule skipped', async () => {
  // budgets.json ships with: web.bundle_js_kb_largest 600, repo.tracked_mb 185, repo.largest_src_file_lines 1500 (required); ci.* optional.
  const over = await budgets.run(ctxWith({ 'web.bundle_js_kb_largest': 900, 'repo.tracked_mb': 100, 'repo.largest_src_file_lines': 100 }));
  assert.equal(over.findings.length, 1);
  assert.equal(over.findings[0].severity, 'high', '50% over is high');
  assert.equal(over.findings[0].metric, 'web.bundle_js_kb_largest');
  assert.deepEqual(over.skipped, {}, 'optional ci budgets do not make the rule unknown');

  const partial = await budgets.run(ctxWith({ 'repo.tracked_mb': 100 }));
  assert.match(partial.skipped['perf/budget-exceeded'], /web\.bundle_js_kb_largest/);
});

test('sizing: efficiency and improvement findings must carry impact and effort', () => {
  const base = { rule: 'r', severity: 'low', confidence: 'low', title: 't', description: 'd', path: 'p', recommendation: 'r', verify: 'v' };
  assert.match(validateFinding({ ...base, category: 'improvement' }).join(), /impact must be/);
  assert.match(validateFinding({ ...base, category: 'efficiency', impact: 'high' }).join(), /effort must be/);
  assert.deepEqual(validateFinding({ ...base, category: 'improvement', impact: 'high', effort: 'low' }), []);
  assert.deepEqual(validateFinding({ ...base, category: 'deficiency' }), [], 'sizing is optional elsewhere');
  assert.match(validateFinding({ ...base, category: 'deficiency', impact: 'huge' }).join(), /impact must be/);
});

test('latestMetrics keeps the previous distinct measurement for deltas; trendCell formats it', () => {
  const runs = [
    { id: 'r1', ended_at: 't1', metrics: { a: 100, b: 5 } },
    { id: 'r2', ended_at: 't2', metrics: { a: 110 } },
    { id: 'r3', ended_at: 't3', metrics: { a: 110 } },
  ];
  const m = latestMetrics(runs);
  assert.equal(m.get('a').value, 110);
  assert.equal(m.get('a').prev.value, 110, 'previous measurement, even if unchanged');
  assert.equal(m.get('b').prev, null);
  assert.equal(trendCell({ value: 110, prev: { value: 100 } }), '+10 (+10%)');
  assert.equal(trendCell({ value: 90, prev: { value: 100 } }), '-10 (-10%)');
  assert.equal(trendCell({ value: 1, prev: null }), 'first measurement');
});

test('backlog ranks by impact over effort, then impact', () => {
  const f = (id, impact, effort) => ({ id, impact, effort });
  const order = [f('A', 'low', 'low'), f('B', 'high', 'medium'), f('C', 'high', 'low'), f('D', 'medium', 'low')].sort(backlogOrder).map((x) => x.id);
  assert.deepEqual(order, ['C', 'D', 'B', 'A']);
  assert.equal(priorityScore(f('x', 'high', 'low')), 3);
});
