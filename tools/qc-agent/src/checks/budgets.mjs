import { readFileSync } from 'node:fs';
import { finding } from '../util.mjs';

export const id = 'budgets';
export const RULES = { 'perf/budget-exceeded': 'A measured metric is over its limit in budgets.json' };

const BUDGETS = new URL('../../budgets.json', import.meta.url);

/**
 * Compares the latest known value of each budgeted metric (this run, else the most recent earlier run) with its
 * `max`. An unmeasured budget is unknown, not a pass: the rule is reported as skipped unless the budget is
 * marked optional (for example timings that only exist after an opt-in `ci` scan).
 */
export async function run(ctx) {
  const budgets = JSON.parse(readFileSync(BUDGETS, 'utf8'));
  const findings = [];
  const unmeasured = [];
  const notes = [];
  let evaluated = 0;
  for (const [name, b] of Object.entries(budgets)) {
    if (name.startsWith('_')) continue;
    const m = ctx.metrics.get(name);
    if (!m) { (b.optional ? notes : unmeasured).push(name); continue; }
    evaluated++;
    if (m.run_id !== ctx.runId) notes.push(`${name} taken from ${m.run_id}`);
    if (m.value > b.max) {
      const pct = Math.round((m.value / b.max - 1) * 100);
      findings.push(finding({
        rule: 'perf/budget-exceeded', category: 'efficiency', severity: m.value > b.max * 1.25 ? 'high' : 'medium', confidence: 'high',
        impact: 'high', effort: 'medium', path: 'tools/qc-agent/budgets.json', key: name, metric: name,
        title: `${name} is ${m.value}, ${pct}% over its budget of ${b.max}`,
        description: `${b.why ?? 'Budgeted metric.'} Measured in ${m.run_id}.`,
        recommendation: b.fix ?? 'Find what grew (git log, a bundle visualizer, timing breakdown) and revert or reduce it; raise the budget in budgets.json only with a written reason.',
        verify: `npm run qc -- metrics shows ${name} at or below ${b.max}.`,
      }));
    }
  }
  const skipped = unmeasured.length ? { 'perf/budget-exceeded': `no measurement for: ${unmeasured.join(', ')}` } : {};
  notes.unshift(`${evaluated} budget(s) evaluated`);
  return { findings, skipped, notes };
}
