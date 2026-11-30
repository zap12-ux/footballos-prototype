import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../src/ledger.mjs';
import { tempDir } from './helpers.mjs';

const f = (over = {}) => ({
  source: 'scanner:code', rule: 'code/eval', category: 'vulnerability', severity: 'high', confidence: 'medium', title: 't',
  description: 'd', path: 'a.js', line: 3, excerpt: 'eval(x)', recommendation: 'r', verify: 'v', ...over,
});
const T = (n) => `2026-01-0${n}T00:00:00.000Z`;

test('new finding gets a stable id; rescan increments occurrences without duplicating', () => {
  const l = new Ledger(tempDir());
  assert.equal(l.ingest({ findings: [f()], covered: new Set(['code/eval']), runId: 'r1', now: T(1) }).new, 1);
  const s = l.ingest({ findings: [f({ line: 9 })], covered: new Set(['code/eval']), runId: 'r2', now: T(2) });
  assert.equal(s.new, 0);
  const [x] = l.load();
  assert.equal(x.id, 'QC-0001');
  assert.equal(x.occurrences, 2);
  assert.equal(x.line, 9, 'line moves with the code; identity does not');
});

test('closes only when the rule was covered; reopens when it returns', () => {
  const l = new Ledger(tempDir());
  l.ingest({ findings: [f()], covered: new Set(['code/eval']), runId: 'r1', now: T(1) });
  l.ingest({ findings: [], covered: new Set(), runId: 'r2', now: T(2) });
  assert.equal(l.load()[0].status, 'open', 'a check that did not cover the rule must not close it');
  assert.equal(l.ingest({ findings: [], covered: new Set(['code/eval']), runId: 'r3', now: T(3) }).fixed, 1);
  assert.equal(l.load()[0].status, 'fixed');
  assert.equal(l.ingest({ findings: [f()], covered: new Set(['code/eval']), runId: 'r4', now: T(4) }).reopened, 1);
  assert.equal(l.load()[0].status, 'open');
  assert.equal(l.load()[0].reopened, 1);
});

test('triage persists across scans and requires a reason to dismiss', () => {
  const l = new Ledger(tempDir());
  l.ingest({ findings: [f()], covered: new Set(['code/eval']), runId: 'r1', now: T(1) });
  assert.throws(() => l.triage('QC-0001', 'false_positive', '', T(1)), /reason/);
  l.triage('QC-0001', 'false_positive', 'fixture', T(1));
  l.ingest({ findings: [f()], covered: new Set(['code/eval']), runId: 'r2', now: T(2) });
  assert.equal(l.load()[0].status, 'false_positive');
});

test('judgment findings are never auto-closed and must validate', () => {
  const l = new Ledger(tempDir());
  const input = { rule: 'agent/authz', category: 'vulnerability', severity: 'high', confidence: 'medium', title: 'IDOR', description: 'd', path: 'a.js', line: 1, recommendation: 'r', verify: 'v' };
  assert.equal(l.addManual(input, { now: T(1) }).created, true);
  assert.equal(l.addManual(input, { now: T(2) }).created, false, 'same finding is deduplicated');
  l.ingest({ findings: [], covered: new Set(['agent/authz']), runId: 'r1', now: T(3) });
  assert.equal(l.load()[0].status, 'open');
  assert.throws(() => l.addManual({ ...input, severity: 'severe' }, { now: T(1) }), /severity/);
  assert.throws(() => l.addManual({ ...input, title: '' }, { now: T(1) }), /title/);
});
