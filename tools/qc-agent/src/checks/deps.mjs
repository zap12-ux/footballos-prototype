import { spawnSync } from 'node:child_process';
import { finding, lineAt } from '../util.mjs';

export const id = 'deps';
export const RULES = {
  'deps/npm-audit': 'Known vulnerabilities in installed dependencies (npm audit; needs the registry)',
  'deps/unpinned-spec': 'Dependency specifiers that float (*, latest, git URLs)',
  'deps/no-lockfile': 'Missing package-lock.json',
};
const SEV = { critical: 'critical', high: 'high', moderate: 'medium', low: 'low', info: 'info' };
const DOWN = { critical: 'high', high: 'medium', medium: 'low', low: 'info', info: 'info' };

function audit(root, args) {
  const r = spawnSync('npm', ['audit', '--json', ...args], { cwd: root, encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  try {
    const j = JSON.parse(r.stdout);
    if (j.error || !j.vulnerabilities) return { error: j.error?.summary || j.error?.code || 'npm audit returned no vulnerability data' };
    return { vulns: j.vulnerabilities };
  } catch {
    return { error: (r.stderr || r.error?.message || 'npm audit produced no JSON').split('\n')[0].slice(0, 200) };
  }
}

export async function run(ctx) {
  const findings = [];
  const skipped = {};
  const notes = [];
  const metrics = {};

  if (!ctx.exists('package-lock.json')) {
    findings.push(finding({ rule: 'deps/no-lockfile', category: 'deficiency', severity: 'medium', confidence: 'high', path: 'package.json', key: 'repo', title: 'No package-lock.json', description: 'Without a lockfile, installs are not reproducible and CI cannot use npm ci.', recommendation: 'Run npm install and commit the lockfile.', verify: 'package-lock.json exists and npm ci succeeds.' }));
    skipped['deps/npm-audit'] = 'no lockfile to audit';
  } else {
    const all = audit(ctx.root, []);
    if (all.error) skipped['deps/npm-audit'] = all.error;
    else {
      const prod = audit(ctx.root, ['--omit=dev']);
      const prodNames = prod.vulns ? new Set(Object.keys(prod.vulns)) : null;
      metrics['deps.audit_total'] = Object.keys(all.vulns).length;
      if (prodNames) metrics['deps.audit_prod'] = prodNames.size;
      if (!prodNames) notes.push('prod-only audit failed; dev/prod split unknown, severities not downgraded');
      for (const [name, v] of Object.entries(all.vulns)) {
        const sev = SEV[v.severity] ?? 'low';
        const devOnly = prodNames ? !prodNames.has(name) : false;
        const via = (v.via ?? []).map((x) => (typeof x === 'string' ? x : x.title)).filter(Boolean);
        const fix = v.fixAvailable === false ? 'no fix available' : v.fixAvailable === true ? 'fix available via npm audit fix' : `fix: ${v.fixAvailable.name}@${v.fixAvailable.version}${v.fixAvailable.isSemVerMajor ? ' (semver-major)' : ''}`;
        findings.push(finding({
          rule: 'deps/npm-audit', category: 'vulnerability', severity: devOnly ? DOWN[sev] : sev, confidence: 'high', path: 'package-lock.json', key: name,
          title: `${name}: ${via[0] ?? 'known vulnerability'}${devOnly ? ' (dev dependency)' : ''}`,
          description: `npm audit reports ${v.severity} severity for ${name} (${v.range}). ${v.isDirect ? 'Direct' : 'Transitive'} dependency. Advisories: ${via.slice(0, 3).join('; ') || 'see npm audit'}. ${devOnly ? 'Only reachable from dev dependencies, so severity is lowered one level. ' : ''}${fix}.`,
          recommendation: v.fixAvailable ? 'Apply the fix in a branch, then run typecheck, tests and build.' : 'Check for a patched release or replace the package; record accepted risk with a reason if neither is possible.',
          verify: `npm audit --json reports no entry for ${name}`,
        }));
      }
    }
  }

  try {
    const lock = JSON.parse(ctx.read('package-lock.json') ?? 'null');
    if (lock?.packages) metrics['deps.installed'] = Object.entries(lock.packages).filter(([k, v]) => k.startsWith('node_modules/') && !v.link).length;
  } catch { notes.push('package-lock.json too large or unreadable for the installed-package count'); }
  let direct = 0;
  for (const p of ctx.files.filter((f) => /(^|\/)package\.json$/.test(f))) {
    const text = ctx.read(p);
    let pkg;
    try { pkg = JSON.parse(text); } catch { continue; }
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      direct += Object.keys(pkg[section] ?? {}).length;
      for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
        if (/^(\*|latest|x)$/.test(spec) || /^(git\+|github:|https?:)/.test(spec)) {
          const line = lineAt(text, text.indexOf(`"${name}"`));
          findings.push(finding({ rule: 'deps/unpinned-spec', category: 'deficiency', severity: 'medium', confidence: 'high', path: p, line, key: `${p}:${name}`, excerpt: `"${name}": "${spec}"`, title: `${name} uses floating spec "${spec}" in ${p}`, description: 'A floating or URL specifier lets a new upstream release (or retargeted ref) change what gets installed.', recommendation: 'Pin to a semver range or exact version.', verify: `${p} pins ${name} to a version range.` }));
        }
      }
    }
  }
  metrics['deps.direct'] = direct;
  return { findings, skipped, notes, metrics };
}
