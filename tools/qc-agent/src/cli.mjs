#!/usr/bin/env node
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ledger } from './ledger.mjs';
import { scan } from './runner.mjs';
import { backlogOrder, isBacklog, renderReport, trendCell } from './report.mjs';
import { latestMetrics } from './coverage.mjs';
import { evaluateGate } from './gate.mjs';
import { CHECKS, DEFAULT_CHECKS } from './checks/index.mjs';
import { SEVERITIES, sevRank } from './util.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

function parse(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) opt[k] = true;
      else { opt[k] = next; i++; }
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

const USAGE = `FootballOS QC agent
  qc scan   [--checks secrets,code,deps,infra,efficiency,ci] [--json]   scan and update the ledger (ci = typecheck/test/build, opt-in)
  qc list   [--status open] [--severity high] [--category vulnerability] [--json]
  qc metrics [--json]              latest value of every performance metric and its change since the previous measurement
  qc backlog [--json]              open efficiency/improvement findings ranked by impact over effort
  qc show   <QC-0001>
  qc triage <QC-0001> --status accepted|wontfix|false_positive|open|fixed [--reason "..."]
  qc add    --json <file|->        add a judgment finding (path must exist; line must be in range)
  qc report [--out <file>]         write Markdown report (default <data-dir>/REPORT.md)
  qc gate   [--fail-on high] [--max-age-hours 24] [--require secrets,code,...] [--allow-skipped] [--quiet]
                                   exit 0 pass | 1 findings | 2 unknown (a required check missing, stale or skipped)
Options: --root <repo> (default: nearest git root), --data-dir <dir> (default <root>/.data/qc or $QC_DATA_DIR)`;

function repoRoot(from) {
  let d = resolve(from);
  while (!existsSync(join(d, '.git'))) {
    const up = dirname(d);
    if (up === d) throw new Error('Not inside a git repository; pass --root');
    d = up;
  }
  return d;
}

const fmt = (f) => `${f.id}  ${f.severity.padEnd(8)} ${f.category.padEnd(13)} ${f.status.padEnd(9)} ${f.path}${f.line ? ':' + f.line : ''}  ${f.title}`;

async function main() {
  const { pos, opt } = parse(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || cmd === 'help' || opt.help) { console.log(USAGE); return 0; }
  const root = opt.root ? resolve(opt.root) : repoRoot(process.cwd());
  const dataDir = resolve(opt['data-dir'] || process.env.QC_DATA_DIR || join(root, '.data', 'qc'));
  const ledger = new Ledger(dataDir);
  const now = new Date().toISOString();

  if (cmd === 'scan') {
    const only = typeof opt.checks === 'string' ? opt.checks.split(',') : undefined;
    const { run } = await scan({ root, dataDir, only });
    if (opt.json) { console.log(JSON.stringify(run, null, 2)); return 0; }
    console.log(`Run ${run.id} on ${run.git.branch}@${run.git.head}${run.git.dirty ? ' (dirty)' : ''}`);
    for (const c of run.checks) {
      const skipped = Object.entries(c.rules_skipped).map(([r, w]) => `skipped ${r} (${w})`).join('; ');
      console.log(`  ${c.ran ? 'ran    ' : 'NOT RAN'} ${c.id.padEnd(10)} ${String(c.findings).padStart(3)} findings  ${c.skipped_reason ?? skipped}`);
    }
    const s = run.summary;
    console.log(`Ledger: ${s.new} new, ${s.reopened} reopened, ${s.fixed} auto-closed, ${s.open_total} open total`);
    console.log(`Findings: ${ledger.file}\nNext: qc report | qc list --status open | qc gate`);
    return 0;
  }
  if (cmd === 'list') {
    let fs = ledger.load();
    if (opt.status) fs = fs.filter((f) => f.status === opt.status);
    if (opt.severity) fs = fs.filter((f) => sevRank(f.severity) >= sevRank(opt.severity));
    if (opt.category) fs = fs.filter((f) => f.category === opt.category);
    fs.sort((a, b) => sevRank(b.severity) - sevRank(a.severity) || a.id.localeCompare(b.id));
    console.log(opt.json ? JSON.stringify(fs, null, 2) : fs.map(fmt).join('\n') || 'No matching findings.');
    return 0;
  }
  if (cmd === 'metrics') {
    const m = latestMetrics(ledger.runs());
    if (opt.json) { console.log(JSON.stringify(Object.fromEntries(m), null, 2)); return 0; }
    if (!m.size) { console.log('No measurements yet. Run: qc scan'); return 0; }
    for (const [name, v] of [...m].sort((a, b) => a[0].localeCompare(b[0]))) console.log(`${name.padEnd(34)} ${String(v.value).padStart(9)}   ${trendCell(v).padEnd(22)} ${v.run_id}`);
    return 0;
  }
  if (cmd === 'backlog') {
    const b = ledger.load().filter(isBacklog).sort(backlogOrder);
    if (opt.json) { console.log(JSON.stringify(b, null, 2)); return 0; }
    console.log(b.map((f, i) => `${String(i + 1).padStart(2)}. ${f.id}  impact ${f.impact.padEnd(6)} effort ${f.effort.padEnd(6)} ${f.path}${f.line ? ':' + f.line : ''}  ${f.title}`).join('\n') || 'Backlog is empty.');
    return 0;
  }
  if (cmd === 'show') {
    const f = ledger.load().find((x) => x.id === pos[1]);
    if (!f) { console.error(`No finding ${pos[1]}`); return 1; }
    console.log(JSON.stringify(f, null, 2));
    return 0;
  }
  if (cmd === 'triage') {
    const f = ledger.triage(pos[1], opt.status, typeof opt.reason === 'string' ? opt.reason : undefined, now);
    console.log(fmt(f));
    return 0;
  }
  if (cmd === 'add') {
    const raw = opt.json === '-' ? readFileSync(0, 'utf8') : readFileSync(String(opt.json), 'utf8');
    const input = JSON.parse(raw);
    // Evidence must exist: an agent cannot log a finding about a file or line it did not see.
    const abs = join(root, input.path ?? '');
    if (!input.path || !existsSync(abs) || !statSync(abs).isFile()) throw new Error(`path does not exist in the repo: ${input.path}`);
    if (input.line != null && input.line > readFileSync(abs, 'utf8').split('\n').length) throw new Error(`line ${input.line} is past the end of ${input.path}`);
    const { finding, created } = ledger.addManual({ rule: 'agent/judgment', source: 'agent:qc', ...input }, { now, runId: ledger.latestRun()?.id ?? null });
    console.log(`${created ? 'Added' : 'Already logged'} ${fmt(finding)}`);
    return 0;
  }
  if (cmd === 'report') {
    const out = typeof opt.out === 'string' ? resolve(opt.out) : join(dataDir, 'REPORT.md');
    writeFileSync(out, renderReport({ findings: ledger.load(), runs: ledger.runs() }));
    console.log(`Wrote ${out}`);
    return 0;
  }
  if (cmd === 'gate') {
    const failOn = typeof opt['fail-on'] === 'string' ? opt['fail-on'] : 'high';
    if (!SEVERITIES.includes(failOn)) throw new Error(`--fail-on must be one of ${SEVERITIES.join('|')}`);
    const required = typeof opt.require === 'string' ? opt.require.split(',') : DEFAULT_CHECKS;
    const res = evaluateGate({ findings: ledger.load(), runs: ledger.runs(), required, failOn, maxAgeHours: Number(opt['max-age-hours'] ?? 24), allowSkipped: !!opt['allow-skipped'] });
    const label = ['PASS', 'FAIL', 'UNKNOWN'][res.code];
    console.log(`QC gate: ${label}${res.reasons.length ? '\n  - ' + res.reasons.join('\n  - ') : ''}`);
    if (opt.quiet) {
      // Counts only: for public CI logs, where finding titles would disclose unfixed issues.
      const by = {};
      for (const f of res.blocking) by[f.severity] = (by[f.severity] ?? 0) + 1;
      if (res.blocking.length) console.log(`  blocking by severity: ${JSON.stringify(by)}`);
    } else for (const f of res.blocking) console.log('  ' + fmt(f));
    return res.code;
  }
  console.error(`Unknown command: ${cmd}\n\n${USAGE}`);
  return 1;
}

main().then((c) => process.exit(c), (e) => { console.error(`qc: ${e.message}`); process.exit(1); });
