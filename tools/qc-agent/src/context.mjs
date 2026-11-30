import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

const BINARY = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.mp4', '.mov', '.pdf', '.zip', '.gz', '.woff', '.woff2', '.ttf', '.docx', '.xlsx', '.pptx', '.db', '.sqlite']);

export function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

/** Files that are tracked or would be committed (untracked but not ignored). Gitignored output is excluded. */
export function makeContext(root) {
  const ls = git(root, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (ls.code !== 0) throw new Error(`git ls-files failed in ${root}: ${ls.err}`);
  const files = ls.out.split('\0').filter(Boolean).filter((p) => existsSync(join(root, p)));
  const cache = new Map();
  return {
    root,
    files,
    exists: (p) => existsSync(join(root, p)),
    size(p) {
      try { return statSync(join(root, p)).size; } catch { return 0; }
    },
    /** Text of a file, or null if binary, over 1 MB, or unreadable. */
    read(p) {
      if (cache.has(p)) return cache.get(p);
      let text = null;
      try {
        if (!BINARY.has(extname(p).toLowerCase()) && statSync(join(root, p)).size <= 1_000_000) text = readFileSync(join(root, p), 'utf8');
      } catch { /* unreadable stays null */ }
      cache.set(p, text);
      return text;
    },
  };
}

export function gitState(root) {
  return {
    head: git(root, ['rev-parse', '--short', 'HEAD']).out || null,
    branch: git(root, ['branch', '--show-current']).out || null,
    dirty: git(root, ['status', '--porcelain']).out.length > 0,
  };
}
