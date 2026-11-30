import { finding, isTest, lineAt, redact, lineText } from '../util.mjs';

export const id = 'secrets';
export const RULES = {
  'secrets/credential-pattern': 'Known credential formats (private keys, cloud/VCS/API tokens) in files that would be committed',
  'secrets/hardcoded-assignment': 'Secret-like assignments with literal values outside tests and mocks',
  'secrets/env-file-committable': '.env files that are tracked or not ignored',
};

const PATTERNS = [
  { name: 'private key block', severity: 'critical', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'AWS access key id', severity: 'high', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub token', severity: 'critical', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/ },
  { name: 'Anthropic/OpenAI-style API key', severity: 'high', re: /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b/ },
  { name: 'Slack token', severity: 'high', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
];
const ASSIGN = /\b[\w-]*(?:secret|passw(?:or)?d|api[_-]?key|auth[_-]?token|access[_-]?token|private[_-]?key)[\w-]*\s*[:=]\s*(['"`])([^'"`\s]{12,})\1/i;
const PLACEHOLDER = /example|changeme|change-me|your[-_ ]|placeholder|xxxx|<[^>]+>|\.\.\.|process\.env|import\.meta|redacted|dummy|fake|sample|test|demo|development|dev-only|not-for-production/i;
// A real credential never contains ten consecutive alphabet or digit characters by chance; test fixtures often do.
const SEQUENCES = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', '0123456789'];
export const looksFake = (s) => SEQUENCES.some((q) => { for (let i = 0; i + 10 <= q.length; i++) if (s.includes(q.slice(i, i + 10))) return true; return false; });
const NOISE_PATH = /(^|\/)(fixtures|mock|mocks)\/|package-lock\.json$|\.lock$|\.svg$/;

export async function run(ctx) {
  const findings = [];
  for (const p of ctx.files) {
    if (/(^|\/)\.env(\..+)?$/.test(p) && !/\.example$/.test(p)) {
      findings.push(finding({
        rule: 'secrets/env-file-committable', category: 'vulnerability', severity: 'high', confidence: 'high', path: p, key: p,
        title: `Environment file ${p} is not ignored by git`,
        description: 'A real .env file that git would commit tends to hold live secrets. Contents were not read.',
        recommendation: 'Add the pattern to .gitignore, remove it from the index with `git rm --cached`, and rotate anything it held.',
        verify: `git check-ignore -q ${p}`,
      }));
      continue;
    }
    const text = ctx.read(p);
    if (!text) continue;
    const lines = text.split('\n');
    for (const pat of PATTERNS) {
      const m = pat.re.exec(text);
      if (!m || looksFake(m[0])) continue;
      const line = lineAt(text, m.index);
      findings.push(finding({
        rule: 'secrets/credential-pattern', category: 'vulnerability', severity: isTest(p) ? 'low' : pat.severity, confidence: isTest(p) ? 'low' : 'medium',
        path: p, line, key: `${pat.name}:${p}`, excerpt: redact(lines[line - 1].trim(), m[0]),
        title: `Possible ${pat.name} in ${p}`,
        description: `A string matching the ${pat.name} format is in a file that would be committed. The value is not stored here.${isTest(p) ? ' It is in a test file, where fake credentials for redaction tests are common; severity is capped at low until confirmed fake.' : ''}`,
        recommendation: 'Confirm whether it is live. If so, revoke and rotate it, remove it from history, and load it from the environment.',
        verify: `grep -nE '<pattern for ${pat.name}>' ${p} returns nothing, and the credential is revoked at its provider`,
      }));
    }
    if (isTest(p) || NOISE_PATH.test(p)) continue;
    for (let i = 0; i < lines.length; i++) {
      const m = ASSIGN.exec(lines[i]);
      if (!m || PLACEHOLDER.test(m[2]) || PLACEHOLDER.test(lines[i].replace(m[0], ''))) continue;
      findings.push(finding({
        rule: 'secrets/hardcoded-assignment', category: 'vulnerability', severity: 'medium', confidence: 'low', path: p, line: i + 1,
        excerpt: redact(lines[i].trim(), m[2]), key: `${p}:${lines[i].replace(m[2], '').trim()}`,
        title: `Secret-like literal assigned in ${p}:${i + 1}`,
        description: 'A name suggesting a credential is assigned a literal value. Heuristic, so review before acting.',
        recommendation: 'Read it from configuration or the environment; if it is a non-secret constant, rename it or triage as false_positive.',
        verify: `Line ${i + 1} of ${p} no longer assigns a literal to a secret-named variable`,
      }));
    }
  }
  return { findings, skipped: {}, notes: [] };
}
