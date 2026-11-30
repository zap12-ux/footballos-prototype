import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATEGORIES, CONFIDENCES, LEVELS, SEVERITIES, STATUSES, fingerprint } from './util.mjs';

const REQUIRED = ['rule', 'category', 'severity', 'confidence', 'title', 'description', 'path', 'recommendation', 'verify'];

/** Returns a list of problems; empty means valid. */
export function validateFinding(f) {
  const errs = [];
  for (const k of REQUIRED) if (typeof f[k] !== 'string' || !f[k].trim()) errs.push(`${k} is required`);
  if (!CATEGORIES.includes(f.category)) errs.push(`category must be one of ${CATEGORIES.join('|')}`);
  if (!SEVERITIES.includes(f.severity)) errs.push(`severity must be one of ${SEVERITIES.join('|')}`);
  if (!CONFIDENCES.includes(f.confidence)) errs.push(`confidence must be one of ${CONFIDENCES.join('|')}`);
  if (f.line != null && !(Number.isInteger(f.line) && f.line > 0)) errs.push('line must be a positive integer');
  const sized = f.category === 'efficiency' || f.category === 'improvement';
  for (const k of ['impact', 'effort']) {
    if (sized ? !LEVELS.includes(f[k]) : f[k] != null && !LEVELS.includes(f[k])) errs.push(`${k} must be one of ${LEVELS.join('|')}${sized ? ` (required for ${f.category} findings)` : ''}`);
  }
  return errs;
}

export class Ledger {
  constructor(dir) {
    this.dir = dir;
    this.file = join(dir, 'findings.jsonl');
    this.runsFile = join(dir, 'runs.jsonl');
  }

  load() {
    if (!existsSync(this.file)) return [];
    return readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }

  save(findings) {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, findings.map((f) => JSON.stringify(f)).join('\n') + (findings.length ? '\n' : ''));
    renameSync(tmp, this.file);
  }

  runs() {
    if (!existsSync(this.runsFile)) return [];
    return readFileSync(this.runsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }

  latestRun() {
    return this.runs().at(-1) ?? null;
  }

  appendRun(run) {
    mkdirSync(this.dir, { recursive: true });
    appendFileSync(this.runsFile, JSON.stringify(run) + '\n');
  }

  nextId(findings) {
    const max = findings.reduce((m, f) => Math.max(m, Number(f.id.replace('QC-', '')) || 0), 0);
    return `QC-${String(max + 1).padStart(4, '0')}`;
  }

  /**
   * Merge one scan into the ledger.
   * - Same fingerprint: refresh evidence, keep triage state; a `fixed` finding that reappears is reopened.
   * - Scanner findings are closed as `fixed` only when their rule was covered this run (the check ran and
   *   did not skip that rule), so a failed or skipped check can never close anything.
   * - Judgment findings (source agent:*) are never auto-closed.
   */
  ingest({ findings: reported, covered, runId, now }) {
    const all = this.load();
    const byFp = new Map(all.map((f) => [f.fingerprint, f]));
    const seen = new Set();
    const summary = { new: 0, reopened: 0, fixed: 0, still_open: 0 };

    for (const r of reported) {
      const fp = fingerprint(r);
      seen.add(fp);
      const cur = byFp.get(fp);
      if (cur) {
        Object.assign(cur, { severity: r.severity, confidence: r.confidence, title: r.title, description: r.description, line: r.line ?? null, excerpt: r.excerpt ?? null, recommendation: r.recommendation, verify: r.verify, impact: r.impact ?? null, effort: r.effort ?? null, metric: r.metric ?? null, last_seen: now, last_run: runId, occurrences: cur.occurrences + 1 });
        if (cur.status === 'fixed') {
          Object.assign(cur, { status: 'open', status_reason: null, fixed_run: null, fixed_at: null, reopened: (cur.reopened ?? 0) + 1 });
          summary.reopened++;
        } else if (cur.status === 'open') summary.still_open++;
      } else {
        const f = {
          id: this.nextId(all), fingerprint: fp, source: r.source, rule: r.rule, category: r.category, severity: r.severity,
          confidence: r.confidence, title: r.title, description: r.description, path: r.path, line: r.line ?? null,
          excerpt: r.excerpt ?? null, recommendation: r.recommendation, verify: r.verify,
          impact: r.impact ?? null, effort: r.effort ?? null, metric: r.metric ?? null,
          status: 'open', status_reason: null, first_seen: now, last_seen: now, first_run: runId, last_run: runId,
          occurrences: 1, reopened: 0, fixed_run: null, fixed_at: null,
        };
        all.push(f);
        byFp.set(fp, f);
        summary.new++;
      }
    }

    for (const f of all) {
      if (seen.has(f.fingerprint) || !f.source.startsWith('scanner:') || !covered.has(f.rule)) continue;
      if (f.status === 'open' || f.status === 'accepted') {
        Object.assign(f, { status: 'fixed', status_reason: 'No longer detected by a scan that covered this rule', fixed_run: runId, fixed_at: now });
        summary.fixed++;
      }
    }
    this.save(all);
    return summary;
  }

  /** Add or refresh a judgment finding. Returns { finding, created }. */
  addManual(input, { now, runId = null }) {
    const errs = validateFinding(input);
    if (errs.length) throw new Error(`Invalid finding: ${errs.join('; ')}`);
    const all = this.load();
    const fp = fingerprint({ ...input, key: input.key ?? input.title });
    const cur = all.find((f) => f.fingerprint === fp);
    if (cur) {
      Object.assign(cur, { last_seen: now, occurrences: cur.occurrences + 1 });
      if (cur.status === 'fixed') Object.assign(cur, { status: 'open', status_reason: null, reopened: cur.reopened + 1 });
      this.save(all);
      return { finding: cur, created: false };
    }
    const f = {
      id: this.nextId(all), fingerprint: fp, source: input.source ?? 'agent:qc', rule: input.rule, category: input.category,
      severity: input.severity, confidence: input.confidence, title: input.title, description: input.description,
      path: input.path, line: input.line ?? null, excerpt: input.excerpt ?? null, recommendation: input.recommendation,
      verify: input.verify, impact: input.impact ?? null, effort: input.effort ?? null, metric: input.metric ?? null, status: 'open', status_reason: null, first_seen: now, last_seen: now, first_run: runId,
      last_run: runId, occurrences: 1, reopened: 0, fixed_run: null, fixed_at: null,
    };
    all.push(f);
    this.save(all);
    return { finding: f, created: true };
  }

  triage(id, status, reason, now) {
    if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join('|')}`);
    if (['accepted', 'wontfix', 'false_positive'].includes(status) && !reason?.trim()) throw new Error(`--reason is required for ${status}`);
    const all = this.load();
    const f = all.find((x) => x.id === id);
    if (!f) throw new Error(`No finding ${id}`);
    Object.assign(f, { status, status_reason: reason ?? null, last_seen: f.last_seen, triaged_at: now });
    if (status === 'fixed') Object.assign(f, { fixed_at: now });
    this.save(all);
    return f;
  }
}
