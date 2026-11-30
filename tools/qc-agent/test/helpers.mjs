import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Throwaway git repo (no commits needed) with the given { path: contents }. */
export function tempRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'qc-test-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}
export const tempDir = () => mkdtempSync(join(tmpdir(), 'qc-data-'));
