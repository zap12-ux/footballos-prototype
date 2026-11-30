#!/usr/bin/env node
// Builds workspace packages only when they are out of date, so the pre-hooks of typecheck, test and build
// stop recompiling dependencies that have not changed (QC-0038).
//
// Usage (from any workspace; paths are repo-relative): node ../../scripts/ensure-built.mjs packages/contracts packages/media
//
// A package is rebuilt when its stamp (dist/.built) is missing, or when anything it was built from is newer:
// src/ (files and directories, so a deleted file counts), package.json, tsconfig*.json, or the stamp of any
// workspace package it depends on (dependencies are ensured first). FORCE_BUILD=1 rebuilds unconditionally.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const STAMP = 'dist/.built';
const force = process.env.FORCE_BUILD === '1';

const readPkg = (dir) => JSON.parse(readFileSync(join(ROOT, dir, 'package.json'), 'utf8'));

// name -> dir for every package under packages/
const workspaces = new Map();
for (const d of readdirSync(join(ROOT, 'packages'))) {
  const dir = `packages/${d}`;
  if (existsSync(join(ROOT, dir, 'package.json'))) workspaces.set(readPkg(dir).name, dir);
}

/** Newest mtime of a path, descending into directories (a directory's own mtime changes when a file is removed). */
function newest(path) {
  const s = statSync(path);
  let m = s.mtimeMs;
  if (s.isDirectory()) {
    for (const e of readdirSync(path)) if (e !== 'node_modules' && e !== 'dist') m = Math.max(m, newest(join(path, e)));
  }
  return m;
}

const done = new Set();

function ensure(dir) {
  if (done.has(dir)) return;
  done.add(dir);
  const abs = join(ROOT, dir);
  const pkg = readPkg(dir);
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => workspaces.has(n)).map((n) => workspaces.get(n));
  for (const d of deps) ensure(d);

  const inputs = ['src', 'package.json', ...readdirSync(abs).filter((f) => /^tsconfig.*\.json$/.test(f))].map((f) => join(abs, f)).filter(existsSync);
  const depStamps = deps.map((d) => join(ROOT, d, STAMP)).filter(existsSync);
  const newestInput = Math.max(...inputs.map(newest), ...depStamps.map((s) => statSync(s).mtimeMs));
  const stamp = join(abs, STAMP);

  if (!force && existsSync(stamp) && statSync(stamp).mtimeMs >= newestInput) {
    console.log(`[ensure-built] ${dir} up to date`);
    return;
  }
  console.log(`[ensure-built] building ${dir}`);
  // --ignore-scripts skips this package's own pre/post hooks (which would call back into this script) but still
  // runs the `build` script itself.
  const r = spawnSync('npm', ['run', 'build', '--ignore-scripts', '--prefix', abs], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
  writeFileSync(stamp, `${new Date().toISOString()}\n`);
}

const targets = process.argv.slice(2);
if (!targets.length) {
  console.error('usage: ensure-built.mjs <packages/dir> [<packages/dir> ...]');
  process.exit(2);
}
for (const t of targets) {
  if (!existsSync(join(ROOT, t, 'package.json'))) {
    console.error(`[ensure-built] no package at ${t}`);
    process.exit(2);
  }
  ensure(t);
}
