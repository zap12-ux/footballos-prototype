import { CHECKS, DEFAULT_CHECKS } from './checks/index.mjs';
import { makeContext, gitState } from './context.mjs';
import { Ledger, validateFinding } from './ledger.mjs';
import { latestMetrics } from './coverage.mjs';

/** Run the selected checks, merge into the ledger, and record a run manifest. */
export async function scan({ root, dataDir, only, now = new Date() }) {
  const ids = only?.length ? only : DEFAULT_CHECKS;
  const unknown = ids.filter((i) => !CHECKS.some((c) => c.id === i));
  if (unknown.length) throw new Error(`Unknown check(s): ${unknown.join(', ')}. Available: ${CHECKS.map((c) => c.id).join(', ')}`);

  const ctx = makeContext(root);
  const ledger = new Ledger(dataDir);
  const started = now.toISOString();
  const runId = `run-${started.replace(/[-:.]/g, '').slice(0, 15)}`;
  // Latest known value of every metric (earlier runs first, then this run's own as checks finish), so budgets
  // can judge a metric that only an earlier scan measured.
  const fresh = {};
  ctx.runId = runId;
  ctx.metrics = new Map([...latestMetrics(ledger.runs())].map(([k, v]) => [k, { value: v.value, run_id: v.run_id }]));
  const reported = [];
  const covered = new Set();
  const checkRecords = [];

  for (const check of CHECKS.filter((c) => ids.includes(c.id))) {
    const t0 = Date.now();
    const rec = { id: check.id, ran: false, skipped_reason: null, rules_skipped: {}, findings: 0, notes: [], duration_ms: 0 };
    try {
      const res = await check.run(ctx);
      const valid = [];
      for (const f of res.findings) {
        const errs = validateFinding(f);
        if (errs.length) rec.notes.push(`dropped malformed finding from ${f.rule}: ${errs.join('; ')}`);
        else valid.push({ ...f, source: `scanner:${check.id}` });
      }
      rec.ran = true;
      rec.findings = valid.length;
      rec.rules_skipped = res.skipped ?? {};
      rec.notes.push(...(res.notes ?? []));
      for (const [k, v] of Object.entries(res.metrics ?? {})) {
        if (typeof v !== 'number' || !Number.isFinite(v)) continue;
        fresh[k] = v;
        ctx.metrics.set(k, { value: v, run_id: runId });
      }
      reported.push(...valid);
      for (const rule of Object.keys(check.RULES)) if (!(rule in rec.rules_skipped)) covered.add(rule);
    } catch (e) {
      rec.skipped_reason = `check crashed: ${e.message}`;
    }
    rec.duration_ms = Date.now() - t0;
    checkRecords.push(rec);
  }

  const summary = ledger.ingest({ findings: reported, covered, runId, now: started });
  const open = ledger.load().filter((f) => f.status === 'open');
  const bySev = {};
  for (const f of open) bySev[f.severity] = (bySev[f.severity] ?? 0) + 1;
  const run = {
    id: runId, started_at: started, ended_at: new Date().toISOString(), root, git: gitState(root),
    checks: checkRecords, requested: ids, metrics: fresh, summary: { ...summary, open_total: open.length, open_by_severity: bySev },
  };
  ledger.appendRun(run);
  return { run, summary: run.summary, ledger };
}
