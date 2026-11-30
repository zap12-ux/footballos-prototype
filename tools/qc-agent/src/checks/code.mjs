import { finding, isSrc, isTest, lineAt, lineText } from '../util.mjs';

export const id = 'code';
export const RULES = {
  'code/eval': 'Dynamic code evaluation (eval, new Function)',
  'code/shell-exec': 'Shell commands built from strings',
  'code/shell-true': 'spawn/execFile with shell: true',
  'code/html-injection': 'Raw HTML sinks (innerHTML, dangerouslySetInnerHTML)',
  'code/sql-interpolation': 'SQL built with template interpolation',
  'code/sql-raw': 'Raw SQL fragments',
  'code/tls-verify-off': 'TLS verification disabled',
  'code/insecure-random': 'Math.random used for tokens, codes or secrets',
  'code/weak-hash': 'MD5 or SHA-1',
  'code/cors-wildcard': 'CORS wildcard origin',
  'code/cookie-flags': 'Session cookies missing httpOnly, sameSite or secure',
  'code/ts-suppress': 'TypeScript checks suppressed',
  'code/empty-catch': 'Swallowed errors',
  'code/console-in-api': 'console.* in the API instead of the structured logger',
  'code/test-only': 'Focused tests (.only) silently skip the rest',
  'code/test-skipped': 'Skipped tests',
  'code/todo-markers': 'TODO/FIXME/HACK backlog in source',
  'api/route-without-auth-guard': 'Route modules with no auth guard referenced',
  'api/no-rate-limiting': 'No rate limiting or lockout anywhere in the API',
};

const LINE_RULES = [
  { rule: 'code/eval', re: /\b(?:eval\s*\(|new\s+Function\s*\()/, category: 'vulnerability', severity: 'high', title: 'Dynamic code evaluation', description: 'eval and new Function run strings as code, so any attacker-influenced input becomes code execution.', recommendation: 'Replace with a parser or a lookup of allowed operations.', verify: 'No eval( or new Function( remains in shipped code.' },
  { rule: 'code/shell-exec', re: /(?:(?<![\w.])|(?<=child_process\.)|(?<=childProcess\.)|(?<=cp\.))(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|[^)\n]*['"]\s*\+)/, category: 'vulnerability', severity: 'high', title: 'Shell command built from a string', description: 'Interpolating values into exec/execSync lets a crafted filename or input inject shell syntax.', recommendation: 'Use execFile/spawn with an argument array and no shell.', verify: 'The call passes arguments as an array and shell is not enabled.' },
  { rule: 'code/shell-true', re: /\bshell\s*:\s*true\b/, category: 'vulnerability', severity: 'medium', title: 'Child process runs through a shell', description: 'shell: true re-introduces shell parsing of arguments.', recommendation: 'Remove shell: true and pass an argument array.', verify: 'No shell: true in the call.' },
  { rule: 'code/html-injection', re: /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML\s*\(/, category: 'vulnerability', severity: 'medium', title: 'Raw HTML sink', description: 'Writing strings as HTML is an XSS path if any part is user, model or uploaded text, all of which this project treats as untrusted.', recommendation: 'Render as text or sanitize with an allowlist sanitizer.', verify: 'The value reaches the DOM as text or through a sanitizer.' },
  { rule: 'code/sql-interpolation', re: /\.(?:prepare|exec)\s*\(\s*`[^`]*\$\{/, category: 'vulnerability', severity: 'high', title: 'SQL built with template interpolation', description: 'Interpolating into a SQL string bypasses parameter binding and enables SQL injection.', recommendation: 'Use bound parameters (?) or the Drizzle query builder.', verify: 'The statement uses placeholders and passes values separately.' },
  { rule: 'code/sql-raw', re: /\bsql\.raw\s*\(/, category: 'vulnerability', severity: 'medium', confidence: 'low', title: 'Raw SQL fragment', description: 'sql.raw skips escaping; safe only for constants.', recommendation: 'Confirm the argument is a constant or allowlisted identifier; otherwise bind a parameter.', verify: 'The argument is provably not user-influenced.' },
  { rule: 'code/tls-verify-off', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, category: 'vulnerability', severity: 'high', title: 'TLS certificate verification disabled', description: 'Disabling verification allows man-in-the-middle on that connection.', recommendation: 'Remove the override; trust a specific CA if a private one is needed.', verify: 'No verification override remains.' },
  { rule: 'code/weak-hash', re: /createHash\(\s*['"](?:md5|sha1)['"]/, category: 'vulnerability', severity: 'low', confidence: 'low', title: 'MD5 or SHA-1 used', description: 'Both are collision-prone; acceptable for non-security checksums only.', recommendation: 'Use SHA-256, or document that this is a non-security checksum.', verify: 'Hash is SHA-256+ or the call is documented as non-security.' },
  { rule: 'code/cors-wildcard', re: /origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]\s*,\s*['"]\*/, category: 'vulnerability', severity: 'medium', title: 'CORS allows any origin', description: 'A wildcard origin exposes authenticated API responses to any website if credentials are ever allowed.', recommendation: 'Allow only PUBLIC_ORIGIN.', verify: 'Origin is the configured public origin.' },
];
const RANDOM = /Math\.random\s*\(/;
const SENSITIVE_WORD = /token|secret|session|passw|code|nonce|salt|key|otp|mfa/i;

const countMatches = (text, re) => (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) ?? []).length;

export async function run(ctx) {
  const findings = [];
  // The scanner's own rule tables contain the very patterns it hunts; the judgment agent reviews this tool instead.
  const src = ctx.files.filter((f) => isSrc(f) && !f.startsWith('tools/qc-agent/'));
  const markers = [];

  for (const p of src) {
    const text = ctx.read(p);
    if (!text) continue;
    const lines = text.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) continue;
      for (const r of LINE_RULES) {
        if (r.re.test(l)) findings.push(finding({ ...r, path: p, line: i + 1, excerpt: l.trim().slice(0, 240), title: `${r.title} in ${p}:${i + 1}` }));
      }
      if (RANDOM.test(l) && SENSITIVE_WORD.test(l)) {
        findings.push(finding({ rule: 'code/insecure-random', category: 'vulnerability', severity: 'medium', confidence: 'low', path: p, line: i + 1, excerpt: l.trim().slice(0, 240), title: `Math.random near a security-sensitive name in ${p}:${i + 1}`, description: 'Math.random is predictable and must not generate tokens, codes or session material.', recommendation: 'Use crypto.randomBytes / crypto.randomInt.', verify: 'The value comes from node:crypto.' }));
      }
    }

    if (/setCookie\s*\(|Set-Cookie/i.test(text)) {
      const missing = ['httpOnly', 'sameSite', 'secure'].filter((flag) => !new RegExp(flag, 'i').test(text));
      if (missing.length) {
        const line = lineAt(text, text.search(/setCookie\s*\(|Set-Cookie/i));
        findings.push(finding({ rule: 'code/cookie-flags', category: 'vulnerability', severity: 'medium', path: p, line, key: p, excerpt: lineText(text, line), title: `Cookie set without ${missing.join(', ')} in ${p}`, description: `The module sets cookies but never references: ${missing.join(', ')}. Missing flags weaken session theft and CSRF defenses.`, recommendation: 'Set httpOnly, sameSite=Lax (or Strict), and secure outside local development.', verify: 'The Set-Cookie header in a live response carries HttpOnly, SameSite and Secure.' }));
      }
    }

    const agg = (rule, re, min, make) => {
      const n = countMatches(text, re);
      if (n >= min) {
        const m = re.exec(text);
        const line = lineAt(text, m.index);
        findings.push(finding({ rule, path: p, line, key: p, excerpt: lineText(text, line), ...make(n, p) }));
      }
    };
    agg('code/ts-suppress', /@ts-ignore|@ts-nocheck/, 1, (n, f) => ({ category: 'deficiency', severity: 'low', title: `TypeScript checks suppressed ${n}x in ${f}`, description: 'Suppression hides real type errors and tends to outlive the problem it was added for.', recommendation: 'Fix the types, or use @ts-expect-error with a reason so it fails when no longer needed.', verify: 'No @ts-ignore or @ts-nocheck in the file.' }));
    agg('code/empty-catch', /catch\s*(?:\([^)]*\))?\s*\{\s*\}/, 1, (n, f) => ({ category: 'deficiency', severity: 'low', title: `${n} empty catch block(s) in ${f}`, description: 'Swallowed errors hide failures; the project rule is to report honestly when a dependency is down.', recommendation: 'Log through the structured logger or handle the specific error; leave a comment if ignoring is intended.', verify: 'Each catch logs, rethrows, or documents why it ignores.' }));
    if (/^apps\/api\/src\//.test(p) && !/logger\.ts$/.test(p) && !/^apps\/api\/src\/scripts\//.test(p)) {
      agg('code/console-in-api', /\bconsole\.(?:log|warn|error|debug)\(/, 1, (n, f) => ({ category: 'deficiency', severity: 'low', title: `console.* used ${n}x in ${f}`, description: 'The API has a structured logger; console output bypasses its redaction and format.', recommendation: 'Use ctx.logger.', verify: 'No console.* in the file.' }));
    }
    for (const m of text.matchAll(/\b(?:TODO|FIXME|HACK)\b/g)) markers.push({ p, line: lineAt(text, m.index) });
  }

  for (const p of ctx.files.filter((x) => isTest(x) && !x.startsWith('tools/qc-agent/'))) {
    const text = ctx.read(p);
    if (!text) continue;
    const only = /\b(?:it|test|describe)\.only\s*\(|\bfdescribe\s*\(|\bfit\s*\(/.exec(text);
    if (only) {
      const line = lineAt(text, only.index);
      findings.push(finding({ rule: 'code/test-only', category: 'deficiency', severity: 'medium', confidence: 'high', path: p, line, excerpt: lineText(text, line), title: `Focused test (.only) in ${p}`, description: 'A focused test makes the runner skip every other test in the run, so a green result proves less than it appears to.', recommendation: 'Remove .only.', verify: 'grep -n "\\.only(" returns nothing in the file.' }));
    }
    const n = countMatches(text, /\b(?:it|test|describe)\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(/);
    if (n) {
      const m = /\b(?:it|test|describe)\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(/.exec(text);
      const line = lineAt(text, m.index);
      findings.push(finding({ rule: 'code/test-skipped', category: 'deficiency', severity: 'low', confidence: 'high', path: p, line, key: p, excerpt: lineText(text, line), title: `${n} skipped test(s) in ${p}`, description: 'Skipped tests are unverified behavior.', recommendation: 'Fix and re-enable, or delete with a note in DECISIONS.md.', verify: 'No .skip in the file.' }));
    }
  }

  if (markers.length) {
    const byFile = {};
    for (const m of markers) byFile[m.p] = (byFile[m.p] ?? 0) + 1;
    const top = Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const first = markers.find((m) => m.p === top[0][0]);
    findings.push(finding({ rule: 'code/todo-markers', category: 'deficiency', severity: 'info', confidence: 'high', path: first.p, line: first.line, key: 'repo', title: `${markers.length} TODO/FIXME/HACK markers across ${Object.keys(byFile).length} source files`, description: `Highest counts: ${top.map(([f, n]) => `${f} (${n})`).join(', ')}.`, recommendation: 'Convert real work to task-board items and delete stale markers.', verify: 'Marker count trends down run over run.' }));
  }

  for (const p of ctx.files.filter((f) => /^apps\/api\/src\/routes\/[^/]+\.ts$/.test(f))) {
    const text = ctx.read(p);
    const n = text ? countMatches(text, /\.(?:get|post|put|patch|delete)\(\s*['"`]/) : 0;
    if (n && !/requireAuth|requireMembership|requireRole/.test(text)) {
      const m = /\.(?:get|post|put|patch|delete)\(\s*['"`]/.exec(text);
      const line = lineAt(text, m.index);
      findings.push(finding({ rule: 'api/route-without-auth-guard', category: 'vulnerability', severity: 'medium', confidence: 'low', path: p, line, key: p, excerpt: lineText(text, line), title: `${p} registers ${n} route(s) and never references an auth guard`, description: 'Routes here may be public by design (health, login, token-authenticated media). File-level check only: a module mixing guarded and public routes is not caught.', recommendation: 'Confirm each route is intentionally public and note why, or add requireAuth.', verify: 'Unauthenticated requests to each route return 401, or the route is documented as public.' }));
    }
  }

  const apiSrc = src.filter((f) => /^apps\/api\/src\//.test(f));
  if (apiSrc.length) {
    const re = /rate.?limit|throttl|lockout|lock_out|too_many_requests|login_attempts|failed_?attempts/i;
    if (!apiSrc.some((f) => re.test(ctx.read(f) ?? ''))) {
      findings.push(finding({ rule: 'api/no-rate-limiting', category: 'vulnerability', severity: 'medium', confidence: 'medium', path: 'apps/api/src/app.ts', key: 'repo', title: 'No rate limiting or account lockout found in the API', description: 'No file under apps/api/src mentions rate limiting, throttling or lockout, so sign-in and MFA-code endpoints may allow unlimited guessing. A reverse proxy could cover this; that is not visible in the repo.', recommendation: 'Add per-IP and per-account limits on /auth endpoints (sign-in and MFA verify first), with lockout and an audit-log entry.', verify: 'Repeated bad MFA codes against /auth/mfa/verify return 429 after the configured limit.' }));
    }
  }
  const loc = (files) => files.reduce((n, f) => n + (ctx.read(f)?.split('\n').length ?? 0), 0);
  const tests = ctx.files.filter((x) => isTest(x) && !x.startsWith('tools/qc-agent/'));
  const srcLoc = loc(src);
  const testLoc = loc(tests);
  const metrics = {
    'repo.src_files': src.length, 'repo.src_loc': srcLoc, 'repo.test_files': tests.length, 'repo.test_loc': testLoc,
    'repo.test_to_src_loc': srcLoc ? Math.round((testLoc / srcLoc) * 100) / 100 : 0,
    'repo.largest_src_file_lines': Math.max(0, ...src.map((f) => ctx.read(f)?.split('\n').length ?? 0)),
  };
  return { findings, skipped: {}, metrics, notes: [`scanned ${src.length} source files and ${tests.length} test files`] };
}
