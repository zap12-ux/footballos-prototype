import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateGate } from '../src/gate.mjs';
import { tempDir, tempRepo } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const NOW = new Date();
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const rec = (id, over = {}) => ({ id, ran: true, skipped_reason: null, rules_skipped: {}, ...over });
const run = (ago, ...checks) => ({ ended_at: hoursAgo(ago), checks });
const open = (severity, status = 'open') => ({ id: 'QC-0001', status, severity, title: 't', path: 'p', category: 'deficiency' });
const gate = (o) => evaluateGate({ findings: [], required: ['code'], now: NOW, ...o });

test('gate: unknown never passes; findings fail; clean passes', () => {
  assert.equal(gate({ runs: [] }).code, 2, 'no scan');
  assert.equal(gate({ runs: [run(1, rec('code'))] }).code, 0, 'clean and fresh');
  assert.equal(gate({ runs: [run(48, rec('code'))] }).code, 2, 'stale scan');
  assert.equal(gate({ runs: [run(1, rec('code', { ran: false, skipped_reason: 'crashed' }))] }).code, 2, 'check did not run');
  const skipped = run(1, rec('code', { rules_skipped: { 'deps/npm-audit': 'offline' } }));
  assert.equal(gate({ runs: [skipped] }).code, 2, 'rule skipped');
  assert.equal(gate({ runs: [skipped], allowSkipped: true }).code, 0, 'owner allowed skips');
  assert.equal(gate({ runs: [run(1, rec('code'))], findings: [open('high')] }).code, 1);
  assert.equal(gate({ runs: [run(1, rec('code'))], findings: [open('medium')], failOn: 'high' }).code, 0);
  assert.equal(gate({ runs: [run(1, rec('code'))], findings: [open('critical', 'accepted')] }).code, 0, 'accepted findings do not block');
});

test('gate: a partial scan cannot refresh checks it did not run', () => {
  const full = run(48, rec('secrets'), rec('code'));
  const ciOnly = run(0.1, rec('ci'));
  assert.equal(gate({ runs: [full, ciOnly], required: ['secrets', 'code'] }).code, 2, 'secrets/code results are 48h old');
  assert.equal(gate({ runs: [full, ciOnly], required: ['ci'] }).code, 0);
  assert.equal(gate({ runs: [ciOnly], required: ['secrets'] }).code, 2, 'never run');
});

test('cli: scan then gate on a repo with an eval; add rejects evidence that does not exist', () => {
  const root = tempRepo({ 'apps/api/src/x.ts': 'eval(y);\n' });
  const data = tempDir();
  const qc = (...a) => spawnSync('node', [CLI, ...a, '--root', root, '--data-dir', data], { encoding: 'utf8', input: '' });
  assert.equal(qc('scan', '--checks', 'secrets,code,infra').status, 0);
  const g = qc('gate', '--fail-on', 'high');
  assert.equal(g.status, 1, g.stdout);
  assert.match(g.stdout, /code\/eval|Dynamic code evaluation/);
  const q = qc('gate', '--fail-on', 'high', '--quiet');
  assert.equal(q.status, 1);
  assert.match(q.stdout, /FAIL/);
  assert.match(q.stdout, /blocking by severity/);
  assert.doesNotMatch(q.stdout, /Dynamic code evaluation|x\.ts/, '--quiet must not print finding titles or paths');

  const base = { rule: 'agent/x', category: 'deficiency', severity: 'low', confidence: 'low', title: 't', description: 'd', recommendation: 'r', verify: 'v' };
  const bad = spawnSync('node', [CLI, 'add', '--json', '-', '--root', root, '--data-dir', data], { encoding: 'utf8', input: JSON.stringify({ ...base, path: 'nope.ts' }) });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /does not exist/);
  const farLine = spawnSync('node', [CLI, 'add', '--json', '-', '--root', root, '--data-dir', data], { encoding: 'utf8', input: JSON.stringify({ ...base, path: 'apps/api/src/x.ts', line: 99 }) });
  assert.match(farLine.stderr, /past the end/);
  const ok = spawnSync('node', [CLI, 'add', '--json', '-', '--root', root, '--data-dir', data], { encoding: 'utf8', input: JSON.stringify({ ...base, path: 'apps/api/src/x.ts', line: 1 }) });
  assert.equal(ok.status, 0, ok.stderr);
});
