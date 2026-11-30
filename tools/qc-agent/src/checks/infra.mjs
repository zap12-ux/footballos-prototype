import { spawnSync } from 'node:child_process';
import { finding, lineAt, lineText } from '../util.mjs';

export const id = 'infra';
export const RULES = {
  'infra/gitignore-gap': 'Sensitive paths not covered by .gitignore',
  'infra/systemd-user': 'Service unit runs as root or has no User=',
  'infra/systemd-hardening': 'Service unit missing core sandboxing directives',
  'infra/systemd-hardening-extra': 'Service unit missing additional sandboxing directives',
  'infra/unit-unverified': 'Service unit is marked as an unverified template',
  'infra/no-backup-timer': 'Backup tooling exists but nothing schedules it',
  'infra/env-example-secret': 'Env example holds a non-placeholder secret value',
  'infra/env-binds-all-interfaces': 'Env example binds the API to all interfaces',
  'infra/workflow-permissions': 'GitHub workflow without explicit token permissions',
  'infra/workflow-pinning': 'GitHub Actions referenced by tag, not commit SHA',
  'infra/workflow-injection': 'Untrusted event data interpolated into shell steps',
  'infra/pull-request-target': 'pull_request_target trigger',
  'infra/ci-no-security-scan': 'CI has no dependency, secret or code scanning step',
};

const CORE = [
  ['NoNewPrivileges', /^NoNewPrivileges\s*=\s*(true|yes)/m],
  ['PrivateTmp', /^PrivateTmp\s*=\s*(true|yes)/m],
  ['ProtectSystem', /^ProtectSystem\s*=\s*(strict|full|true|yes)/m],
  ['ProtectHome', /^ProtectHome\s*=\s*(true|yes|read-only)/m],
  ['Restart', /^Restart\s*=\s*(on-failure|always|on-abnormal)/m],
];
const EXTRA = [
  ['CapabilityBoundingSet', /^CapabilityBoundingSet\s*=/m],
  ['RestrictAddressFamilies', /^RestrictAddressFamilies\s*=/m],
  ['ProtectKernelModules', /^ProtectKernelModules\s*=\s*(true|yes)/m],
  ['PrivateDevices', /^PrivateDevices\s*=\s*(true|yes)/m],
  ['LockPersonality', /^LockPersonality\s*=\s*(true|yes)/m],
  ['RestrictNamespaces', /^RestrictNamespaces\s*=\s*(true|yes)/m],
  ['SystemCallArchitectures', /^SystemCallArchitectures\s*=/m],
];
const PLACEHOLDER = /example|changeme|change-me|your|<|xxx|replace|placeholder|\.\.\.|^$/i;

export async function run(ctx) {
  const findings = [];

  for (const probe of ['.env', '.env.local', '.data/qc-probe.db', 'qc-probe.db', 'node_modules/qc-probe']) {
    const r = spawnSync('git', ['check-ignore', '-q', probe], { cwd: ctx.root });
    if (r.status === 1) findings.push(finding({ rule: 'infra/gitignore-gap', category: 'vulnerability', severity: probe.startsWith('.env') ? 'high' : 'medium', confidence: 'high', path: '.gitignore', key: probe, title: `.gitignore does not cover ${probe}`, description: 'Files matching this path would be committed. Environment files hold secrets; .data holds databases and media.', recommendation: `Add a pattern covering ${probe}.`, verify: `git check-ignore -q ${probe} exits 0` }));
  }

  const units = ctx.files.filter((f) => /^deploy\/systemd\/.+\.service$/.test(f));
  for (const p of units) {
    const text = ctx.read(p) ?? '';
    const user = /^User\s*=\s*(\S+)/m.exec(text);
    if (!user || user[1] === 'root') findings.push(finding({ rule: 'infra/systemd-user', category: 'vulnerability', severity: 'high', confidence: 'high', path: p, key: p, title: `${p} runs as root`, description: 'The service has no unprivileged User=, so a compromise gets root.', recommendation: 'Add a dedicated User= and Group=.', verify: `systemctl show -p User ${p.split('/').pop()} is not root` }));
    const missing = CORE.filter(([, re]) => !re.test(text)).map(([n]) => n);
    if (missing.length) findings.push(finding({ rule: 'infra/systemd-hardening', category: 'vulnerability', severity: 'medium', confidence: 'high', path: p, key: p, title: `${p} lacks core sandboxing: ${missing.join(', ')}`, description: 'Core isolation directives are absent or set to weaker values than the rest of the unit assumes.', recommendation: `Set ${missing.join(', ')} to their protective values.`, verify: `systemd-analyze security ${p.split('/').pop()} lists none of them as UNSAFE` }));
    const extra = EXTRA.filter(([, re]) => !re.test(text)).map(([n]) => n);
    if (extra.length) findings.push(finding({ rule: 'infra/systemd-hardening-extra', category: 'vulnerability', severity: 'low', confidence: 'medium', path: p, key: p, title: `${p} could add ${extra.length} more sandboxing directives`, description: `Not set: ${extra.join(', ')}. Verify against the real workload on the host (this scanner cannot run systemd-analyze). Do not add MemoryDenyWriteExecute: Node's JIT needs writable-executable memory.`, recommendation: 'Add the directives the service tolerates and run systemd-analyze security on the host.', verify: 'systemd-analyze security score improves on the deployment host.' }));
    const mark = /unverified/i.exec(text);
    if (mark) findings.push(finding({ rule: 'infra/unit-unverified', category: 'deficiency', severity: 'info', confidence: 'high', path: p, line: lineAt(text, mark.index), key: p, excerpt: lineText(text, lineAt(text, mark.index)), title: `${p} is an unverified template`, description: 'The unit says it has not been run on a host and ExecStart is a placeholder, so the production start path is unproven.', recommendation: 'Install it on a staging host, confirm start, restart and stop, then drop the marker.', verify: 'systemctl status footballos-api shows active on staging after reboot.' }));
  }

  if (ctx.exists('scripts/backup-sqlite.mjs') && !ctx.files.some((f) => /^deploy\/systemd\/.+\.timer$/.test(f))) {
    const readme = ctx.read('deploy/README.md') ?? '';
    const m = /systemd timer/i.exec(readme);
    findings.push(finding({ rule: 'infra/no-backup-timer', category: 'deficiency', severity: 'medium', confidence: 'medium', path: m ? 'deploy/README.md' : 'scripts/backup-sqlite.mjs', line: m ? lineAt(readme, m.index) : null, key: 'repo', excerpt: m ? lineText(readme, lineAt(readme, m.index)) : null, title: 'Backup tooling exists but no shipped unit schedules it', description: 'Backups and verified restore are implemented, but no .timer unit ships with the deploy files, so backups depend on someone remembering to wire one up. Host-level cron would not be visible here.', recommendation: 'Add footballos-backup.service and .timer under deploy/systemd, with a restore drill reminder.', verify: 'systemctl list-timers shows footballos-backup.timer on the host and a fresh verified backup exists.' }));
  }

  for (const p of ctx.files.filter((f) => /(^|\/)\.env\.example$|(^|\/)[^/]+\.env\.example$/.test(f))) {
    const text = ctx.read(p) ?? '';
    text.split('\n').forEach((l, i) => {
      const m = /^\s*([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_KEY|ACCESS_KEY))\s*=\s*(.*)$/.exec(l);
      if (m && m[2].trim() && !/^\d+$/.test(m[2].trim()) && !PLACEHOLDER.test(m[2].trim())) findings.push(finding({ rule: 'infra/env-example-secret', category: 'vulnerability', severity: 'high', confidence: 'medium', path: p, line: i + 1, key: `${p}:${m[1]}`, excerpt: `${m[1]}=[REDACTED:${m[2].trim().length}]`, title: `${p} sets ${m[1]} to a non-placeholder value`, description: 'Example env files get copied to real hosts; a real-looking value tends to become the production secret.', recommendation: 'Leave it empty and document how to generate one.', verify: `${m[1]}= is empty in ${p}` }));
      if (/^\s*HOST\s*=\s*0\.0\.0\.0/.test(l)) findings.push(finding({ rule: 'infra/env-binds-all-interfaces', category: 'vulnerability', severity: 'medium', confidence: 'high', path: p, line: i + 1, key: p, excerpt: l.trim(), title: `${p} binds the API to all interfaces`, description: 'The design is loopback plus a TLS reverse proxy; 0.0.0.0 exposes the API directly.', recommendation: 'Use HOST=127.0.0.1.', verify: `HOST=127.0.0.1 in ${p}` }));
    });
  }

  const workflows = ctx.files.filter((f) => /^\.github\/workflows\/.+\.ya?ml$/.test(f));
  let scanSeen = false;
  for (const p of workflows) {
    const text = ctx.read(p) ?? '';
    if (/audit|codeql|gitleaks|trufflehog|semgrep|dependency-review|osv-scanner|snyk/i.test(text)) scanSeen = true;
    if (!/^permissions:/m.test(text)) findings.push(finding({ rule: 'infra/workflow-permissions', category: 'vulnerability', severity: 'medium', confidence: 'high', path: p, key: p, title: `${p} has no top-level permissions`, description: 'Without it the GITHUB_TOKEN gets the repository default, often write access.', recommendation: 'Add `permissions: contents: read` and widen per job only as needed.', verify: `${p} starts with an explicit permissions block.` }));
    if (/^[^#\n]*\bpull_request_target\b/m.test(text)) findings.push(finding({ rule: 'infra/pull-request-target', category: 'vulnerability', severity: 'high', confidence: 'medium', path: p, key: p, title: `${p} uses pull_request_target`, description: 'It runs with secrets and write token in the base repo context; checking out PR code there enables pwn-requests.', recommendation: 'Use pull_request unless base-context is essential, and never check out PR head code in it.', verify: 'No pull_request_target trigger, or no PR-head checkout in that job.' }));
    const lines = text.split('\n');
    const unpinned = { first: [], third: [] };
    lines.forEach((l, i) => {
      const u = /^\s*-?\s*uses:\s*([\w.-]+\/[\w./-]+)@(\S+)/.exec(l);
      if (u && !/^[0-9a-f]{40}$/.test(u[2])) (/^(actions|github)\//.test(u[1]) ? unpinned.first : unpinned.third).push({ n: i + 1, ref: `${u[1]}@${u[2]}` });
      if (/\$\{\{\s*github\.(event\.(issue|pull_request|comment|review|head_commit|commits)[^}]*\.(title|body|message|name|ref|label)|head_ref)/.test(l) && !/^\s*(if|with|name):/.test(l)) {
        findings.push(finding({ rule: 'infra/workflow-injection', category: 'vulnerability', severity: 'high', confidence: 'low', path: p, line: i + 1, excerpt: l.trim(), title: `Untrusted event data interpolated in ${p}:${i + 1}`, description: 'Attacker-controlled text (PR title, branch name, comment) expanded inside a shell step can inject commands.', recommendation: 'Pass it through an env: variable and quote it in the script.', verify: 'The expression appears only under env:.' }));
      }
    });
    for (const [kind, list, sev] of [['third-party', unpinned.third, 'medium'], ['first-party', unpinned.first, 'low']]) {
      if (list.length) findings.push(finding({ rule: 'infra/workflow-pinning', category: 'vulnerability', severity: sev, confidence: 'high', path: p, line: list[0].n, key: `${p}:${kind}`, excerpt: list[0].ref, title: `${list.length} ${kind} action(s) in ${p} pinned by tag, not SHA`, description: `Tags can be moved; a compromised tag runs attacker code in CI. Examples: ${list.slice(0, 3).map((x) => x.ref).join(', ')}.`, recommendation: 'Pin to full commit SHAs and let Dependabot bump them.', verify: 'Every uses: line ends in a 40-character SHA.' }));
    }
  }
  if (workflows.length && !scanSeen) findings.push(finding({ rule: 'infra/ci-no-security-scan', category: 'deficiency', severity: 'medium', confidence: 'medium', path: workflows.find((w) => /ci\.ya?ml$/.test(w)) ?? workflows[0], key: 'repo', title: 'CI has no dependency, secret or code scanning step', description: 'No workflow mentions npm audit, CodeQL, gitleaks, dependency-review or a similar scanner, so vulnerable dependencies and leaked secrets can merge with a green build. Repository-level GitHub settings (secret scanning, Dependabot) are not visible from the files.', recommendation: 'Add a job that runs `npm run qc -- scan` and then `gate`, plus npm audit and dependency review on pull requests.', verify: 'A pull request with a known-vulnerable dependency fails CI.' }));

  return { findings, skipped: {}, notes: ['not checked: branch protection, repo security settings, live hosts, git history'] };
}
