import { createHash } from 'node:crypto';

export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
export const CATEGORIES = ['vulnerability', 'deficiency', 'efficiency', 'improvement'];
export const LEVELS = ['low', 'medium', 'high'];
/** Value over cost: impact (1-3) divided by effort (1-3). Higher is a better next move. */
export const priorityScore = (f) => (LEVELS.indexOf(f.impact) + 1) / (LEVELS.indexOf(f.effort) + 1);
export const CONFIDENCES = ['low', 'medium', 'high'];
export const STATUSES = ['open', 'fixed', 'accepted', 'wontfix', 'false_positive'];
export const sevRank = (s) => SEVERITIES.indexOf(s);

export const isTest = (p) => /(^|\/)(test|tests|__tests__|e2e)\//.test(p) || /\.(test|spec)\.[cm]?[tj]sx?$/.test(p);
export const isSrc = (p) =>
  /^(apps|packages|tools)\//.test(p) && /\.[cm]?[tj]sx?$/.test(p) && !isTest(p) && !/(^|\/)(dist|node_modules)\//.test(p);

/** 1-based line number of a character offset. */
export function lineAt(text, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

export const lineText = (text, line) => (text.split('\n')[line - 1] ?? '').trim().slice(0, 240);

/** Stable identity: survives line shifts because it hashes rule, path and a key (or the normalized excerpt). */
export function fingerprint(f) {
  const basis = f.key ?? (f.excerpt ?? '').replace(/\s+/g, ' ').trim();
  return createHash('sha1').update([f.rule, f.path ?? '', basis].join('\0')).digest('hex').slice(0, 16);
}

export function finding(base) {
  return { confidence: 'medium', ...base };
}

/** Replace a matched secret span with a length marker so ledgers and reports never hold the value. */
export function redact(line, match) {
  return line.replace(match, `[REDACTED:${match.length}]`).slice(0, 240);
}
