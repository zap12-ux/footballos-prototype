import { CATEGORIES, SEVERITIES, priorityScore, sevRank } from './util.mjs';
import { CHECKS } from './checks/index.mjs';
import { latestMetrics, latestPerCheck } from './coverage.mjs';

const NOT_CHECKED = [
  'Live hosts: the running systemd units, reverse proxy, TLS, firewall and Ollama exposure',
  'GitHub settings: branch protection, required reviews, secret scanning, Dependabot',
  'Secrets that exist only in git history (scans cover the working tree)',
  'Authorization correctness per route and role (judgment pass; scanner checks file-level guard use only)',
  'Runtime behavior: logs, error rates, latency, test coverage',
];

const fmtNum = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));
export function trendCell(m) {
  if (!m.prev) return 'first measurement';
  const d = m.value - m.prev.value;
  if (d === 0) return 'unchanged';
  const pct = m.prev.value ? ` (${d > 0 ? '+' : ''}${Math.round((d / m.prev.value) * 100)}%)` : '';
  return `${d > 0 ? '+' : ''}${fmtNum(d)}${pct}`;
}
export const backlogOrder = (a, b) => priorityScore(b) - priorityScore(a) || ['low', 'medium', 'high'].indexOf(b.impact) - ['low', 'medium', 'high'].indexOf(a.impact) || a.id.localeCompare(b.id);
export const isBacklog = (f) => f.status === 'open' && (f.category === 'efficiency' || f.category === 'improvement');

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderReport({ findings, runs }) {
  const run = runs.at(-1);
  const open = findings.filter((f) => f.status === 'open');
  const order = (a, b) => sevRank(b.severity) - sevRank(a.severity) || CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.id.localeCompare(b.id);
  const L = [];
  L.push('# FootballOS QC report', '');
  if (!run) {
    L.push('No scan has been recorded yet. Run `npm run qc -- scan`.');
    return L.join('\n') + '\n';
  }
  L.push(`Run \`${run.id}\` at ${run.started_at} on \`${run.git.branch ?? 'detached'}@${run.git.head}\`${run.git.dirty ? ' (working tree had uncommitted changes)' : ''}.`, '');
  L.push('Scanner results are heuristics: confidence is stated per finding, and low-confidence items are review candidates, not confirmed defects.', '');

  L.push('## Coverage (each check\'s most recent run)', '', '| Check | Last run | Ran | Findings | Notes |', '|---|---|---|---|---|');
  const latest = latestPerCheck(runs);
  for (const check of CHECKS) {
    const hit = latest.get(check.id);
    if (!hit) { L.push(`| ${check.id} | never | no | | Not run yet |`); continue; }
    const { rec, run: r } = hit;
    const skipped = Object.entries(rec.rules_skipped ?? {}).map(([rule, why]) => `skipped ${rule}: ${why}`);
    L.push(`| ${rec.id} | ${r.ended_at.slice(0, 16).replace('T', ' ')}Z | ${rec.ran ? 'yes' : `no (${esc(rec.skipped_reason)})`} | ${rec.findings} | ${esc([...skipped, ...rec.notes].join('; '))} |`);
  }
  L.push('', '**Not checked by any scan:**', '', ...NOT_CHECKED.map((x) => `- ${x}`), '');

  L.push('## Open findings by severity', '', `| | ${CATEGORIES.join(' | ')} | total |`, `|---|${CATEGORIES.map(() => '---').join('|')}|---|`);
  for (const s of [...SEVERITIES].reverse()) {
    const row = CATEGORIES.map((c) => open.filter((f) => f.severity === s && f.category === c).length);
    L.push(`| ${s} | ${row.join(' | ')} | ${row.reduce((a, b) => a + b, 0)} |`);
  }
  L.push('', `Changes this run: ${run.summary.new} new, ${run.summary.reopened} reopened, ${run.summary.fixed} auto-closed.`, '');

  const metrics = latestMetrics(runs);
  L.push('## Performance metrics', '');
  if (!metrics.size) L.push('No measurements yet.', '');
  else {
    L.push('| Metric | Latest | Change since previous measurement | Measured |', '|---|---|---|---|');
    for (const [name, m] of [...metrics].sort((a, b) => a[0].localeCompare(b[0]))) L.push(`| ${name} | ${fmtNum(m.value)} | ${trendCell(m)} | ${m.run_id} |`);
    L.push('', 'Timings are wall-clock on the machine that ran the scan, so compare them only against runs from the same machine.', '');
  }

  const backlog = open.filter(isBacklog).sort(backlogOrder);
  L.push('## Improvement backlog (impact / effort, best value first)', '');
  if (!backlog.length) L.push('None.', '');
  else {
    L.push('| # | ID | Impact | Effort | Metric | What |', '|---|---|---|---|---|---|');
    backlog.forEach((f, i) => L.push(`| ${i + 1} | ${f.id} | ${f.impact} | ${f.effort} | ${f.metric ?? ''} | ${esc(f.title)} |`));
    L.push('');
  }

  L.push('## Open findings', '');
  if (!open.length) L.push('None.', '');
  for (const f of open.sort(order)) {
    L.push(`### ${f.id} · ${f.severity} · ${f.category} · confidence ${f.confidence}`, '', `**${f.title}**`, '', f.description, '');
    L.push(`- Where: \`${f.path}${f.line ? `:${f.line}` : ''}\`${f.excerpt ? ` — \`${f.excerpt.replace(/`/g, "'")}\`` : ''}`);
    L.push(`- Fix: ${f.recommendation}`, `- Verify: ${f.verify}`, `- Source: ${f.source} · rule ${f.rule} · first seen ${f.first_seen.slice(0, 10)}${f.reopened ? ` · reopened ${f.reopened}x` : ''}`, '');
  }

  const other = findings.filter((f) => f.status !== 'open');
  if (other.length) {
    L.push('## Closed, accepted or dismissed', '', '| ID | Status | Severity | Title | Reason |', '|---|---|---|---|---|');
    for (const f of other.sort(order)) L.push(`| ${f.id} | ${f.status} | ${f.severity} | ${esc(f.title)} | ${esc(f.status_reason)} |`);
    L.push('');
  }
  return L.join('\n') + '\n';
}
