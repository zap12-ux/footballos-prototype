import { latestPerCheck } from './coverage.mjs';
import { sevRank } from './util.mjs';

/**
 * Delivery gate. Exit codes: 0 pass, 1 open findings at or above the threshold, 2 unknown.
 * Unknown (never passes) means a required check has never run, did not run in its latest scan, has skipped
 * rules, or was last run longer ago than maxAgeHours. Freshness is judged per check across all runs, so a
 * partial scan (`--checks ci`) cannot make stale secrets or dependency results look current.
 */
export function evaluateGate({ findings, runs, required, failOn = 'high', maxAgeHours = 24, allowSkipped = false, now = new Date() }) {
  if (!runs.length) return { code: 2, reasons: ['No scan recorded. Run `qc scan` first.'], blocking: [] };
  const reasons = [];
  const latest = latestPerCheck(runs);
  for (const id of required) {
    const hit = latest.get(id);
    if (!hit) { reasons.push(`Check ${id} has never been run.`); continue; }
    const ageH = (now - new Date(hit.run.ended_at)) / 3_600_000;
    if (ageH > maxAgeHours) reasons.push(`Check ${id} last ran ${ageH.toFixed(1)}h ago (max ${maxAgeHours}h).`);
    if (allowSkipped) continue;
    if (!hit.rec.ran) reasons.push(`Check ${id} did not run in its latest scan: ${hit.rec.skipped_reason}`);
    for (const [rule, why] of Object.entries(hit.rec.rules_skipped ?? {})) reasons.push(`Rule skipped: ${rule}: ${why}`);
  }
  const blocking = findings.filter((f) => f.status === 'open' && sevRank(f.severity) >= sevRank(failOn));
  if (blocking.length) return { code: 1, reasons: [...reasons, `${blocking.length} open finding(s) at ${failOn} or above.`], blocking };
  return { code: reasons.length ? 2 : 0, reasons, blocking: [] };
}
