import { spawnSync } from 'node:child_process';
import { finding } from '../util.mjs';
import { parseTestOutput } from '../parse-test-output.mjs';

export const id = 'ci';
export const RULES = {
  'ci/typecheck': 'npm run typecheck passes',
  'ci/test': 'npm test passes',
  'ci/build': 'npm run build passes',
};
export const OPT_IN = true;

const r1 = (n) => Math.round(n * 10) / 10;

export async function run(ctx) {
  const findings = [];
  const notes = [];
  const metrics = {};
  let total = 0;
  for (const [rule, script] of [['ci/typecheck', 'typecheck'], ['ci/test', 'test'], ['ci/build', 'build']]) {
    const t0 = Date.now();
    // An inherited silent loglevel (e.g. the scan was started with `npm run -s`) removes the `> pkg@ver test` banners the
    // per-suite parser keys on, so pin the level and strip colors.
    const r = spawnSync('npm', ['run', script, '--loglevel=notice'], { cwd: ctx.root, encoding: 'utf8', timeout: 900_000, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, npm_config_loglevel: 'notice', FORCE_COLOR: '0', NO_COLOR: '1' } });
    const secs = (Date.now() - t0) / 1000;
    total += secs;
    metrics[`ci.${script}_s`] = r1(secs);
    notes.push(`${script}: exit ${r.status} in ${Math.round(secs)}s`);
    if (script === 'test') {
      const per = parseTestOutput(`${r.stdout}\n${r.stderr}`);
      let sum = 0;
      let count = 0;
      for (const [pkg, v] of Object.entries(per)) {
        if (v.seconds != null) { metrics[`ci.test_s.${pkg}`] = r1(v.seconds); sum += v.seconds; }
        if (v.tests != null) { metrics[`tests.${pkg}`] = v.tests; count += v.tests; }
      }
      if (Object.keys(per).length) {
        metrics['tests.total'] = count;
        // Wall time not spent inside any suite: pre-hooks (dependency rebuilds), npm and runner start-up.
        metrics['ci.test_overhead_s'] = r1(Math.max(0, secs - sum));
        const slow = Object.entries(per).filter(([, v]) => v.seconds != null).sort((a, b) => b[1].seconds - a[1].seconds).slice(0, 3);
        notes.push(`slowest suites: ${slow.map(([p, v]) => `${p} ${v.seconds.toFixed(1)}s`).join(', ')}; ${r1(secs - sum)}s outside suites`);
      } else notes.push('could not parse per-suite test output; breakdown unavailable');
    }
    if (r.status !== 0) {
      const tail = `${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-12).join('\n');
      findings.push(finding({ rule, category: 'deficiency', severity: 'high', confidence: 'high', path: 'package.json', key: script, excerpt: tail.slice(-600), title: `npm run ${script} fails (exit ${r.status ?? 'timeout'})`, description: `The ${script} gate fails on this checkout, so CI would fail and delivery should stop. Last output is in the excerpt.`, recommendation: `Fix the failure shown by npm run ${script}.`, verify: `npm run ${script} exits 0` }));
    }
  }
  metrics['ci.total_s'] = r1(total);
  return { findings, skipped: {}, notes, metrics };
}
