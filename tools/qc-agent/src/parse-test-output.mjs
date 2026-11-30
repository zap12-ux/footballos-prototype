/**
 * Per-workspace test counts and durations from the combined output of `npm test --workspaces`.
 * Understands vitest ("Tests  111 passed", "Duration  33.85s") and node:test ("ℹ tests 14", "ℹ duration_ms 1896.2").
 * Returns { '<pkg>': { tests, seconds } } keyed by the name after the scope; a package with no recognizable
 * summary is omitted rather than guessed.
 */
export function parseTestOutput(raw) {
  const out = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  const parts = out.split(/^> @[\w-]+\/([\w-]+)@[\w.-]+ test$/m);
  const res = {};
  for (let i = 1; i < parts.length; i += 2) {
    const body = parts[i + 1];
    let tests = null;
    let seconds = null;
    const v = /^\s*Tests\s+(.*)$/m.exec(body);
    if (v) tests = [...v[1].matchAll(/(\d+)\s+(?:passed|failed)/g)].reduce((n, m) => n + Number(m[1]), 0);
    const vd = /^\s*Duration\s+(?:(\d+)m\s*)?([\d.]+)(ms|s)/m.exec(body);
    if (vd) seconds = (vd[1] ? Number(vd[1]) * 60 : 0) + (vd[3] === 'ms' ? Number(vd[2]) / 1000 : Number(vd[2]));
    const nt = /^ℹ tests (\d+)/m.exec(body);
    if (nt) tests = Number(nt[1]);
    const nd = /^ℹ duration_ms ([\d.]+)/m.exec(body);
    if (nd) seconds = Number(nd[1]) / 1000;
    if (tests != null || seconds != null) res[parts[i]] = { tests, seconds };
  }
  return res;
}
