import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeContext } from '../src/context.mjs';
import * as secrets from '../src/checks/secrets.mjs';
import * as code from '../src/checks/code.mjs';
import * as infra from '../src/checks/infra.mjs';
import { tempRepo } from './helpers.mjs';

const ruleSet = (res) => new Set(res.findings.map((x) => x.rule));
// Built at runtime so this test file itself never contains a credential-shaped literal.
const FAKE_KEY = 'AKIA' + 'Q7R2M5X8B3N6C4D9';

test('secrets: flags credential formats but never stores the value', async () => {
  const root = tempRepo({ 'src/a.js': `const k = '${FAKE_KEY}';\n`, '.env': 'X=1\n' });
  const res = await secrets.run(makeContext(root));
  assert.ok(ruleSet(res).has('secrets/credential-pattern'));
  assert.ok(ruleSet(res).has('secrets/env-file-committable'));
  assert.ok(!JSON.stringify(res.findings).includes(FAKE_KEY), 'secret value must not appear in any finding');
  assert.match(res.findings.find((x) => x.rule === 'secrets/credential-pattern').excerpt, /\[REDACTED:20\]/);
});

test('secrets: sequential-alphabet fixtures are not reported, random-looking values still are', async () => {
  const fake = 'sk-ant-api03-' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + '0123456789';
  const real = 'sk-ant-' + 'q7Rm2XvB9nLc4TdW8hKj3YpZ6sFa1GeU5oIt0NbV';
  const res = await secrets.run(makeContext(tempRepo({ 'src/a.js': `const a = '${fake}';\n`, 'src/b.js': `const b = '${real}';\n` })));
  assert.deepEqual(res.findings.map((x) => x.path), ['src/b.js']);
});

test('secrets: ignored .env is not reported; placeholders and tests are quiet', async () => {
  const root = tempRepo({ '.gitignore': '.env\n', '.env': 'X=1\n', 'apps/api/src/c.ts': "const password = 'change-me-in-production';\n" });
  const res = await secrets.run(makeContext(root));
  assert.equal(res.findings.length, 0);
});

test('code: detects eval, SQL interpolation, shell exec; skips tests and comments', async () => {
  const root = tempRepo({
    'apps/api/src/services/x.ts': 'const a = eval(input);\ndb.prepare(`select * from t where id = ${id}`);\nexecSync(`ls ${dir}`);\n// eval(commented)\n',
    'apps/api/src/test/x.test.ts': 'eval(ok);\n',
  });
  const res = await code.run(makeContext(root));
  const rules = ruleSet(res);
  for (const r of ['code/eval', 'code/sql-interpolation', 'code/shell-exec']) assert.ok(rules.has(r), r);
  assert.equal(res.findings.filter((x) => x.rule === 'code/eval').length, 1);
});

test('code: flags .only in tests as a deficiency', async () => {
  const root = tempRepo({ 'apps/api/src/test/a.test.ts': "it.only('x', () => {});\n" });
  assert.ok(ruleSet(await code.run(makeContext(root))).has('code/test-only'));
});

test('infra: systemd unit running as root without hardening is flagged', async () => {
  const root = tempRepo({ 'deploy/systemd/app.service': '[Service]\nExecStart=/usr/bin/node x.js\n' });
  const res = await infra.run(makeContext(root));
  const rules = ruleSet(res);
  assert.ok(rules.has('infra/systemd-user'));
  assert.ok(rules.has('infra/systemd-hardening'));
});

test('infra: env example with a numeric TOKENS limit is not a secret; a real-looking secret is', async () => {
  const root = tempRepo({ 'deploy/env/api.env.example': 'MAX_OUTPUT_TOKENS=4096\nSESSION_SECRET=sup3r-l0ng-real-looking-value\nHOST=0.0.0.0\n' });
  const res = await infra.run(makeContext(root));
  const bad = res.findings.filter((x) => x.rule === 'infra/env-example-secret');
  assert.equal(bad.length, 1);
  assert.match(bad[0].title, /SESSION_SECRET/);
  assert.ok(!JSON.stringify(res.findings).includes('sup3r'));
  assert.ok(ruleSet(res).has('infra/env-binds-all-interfaces'));
});

test('infra: workflow without permissions, with tag-pinned third-party action and pull_request_target', async () => {
  const root = tempRepo({ '.github/workflows/ci.yml': 'on: pull_request_target\njobs:\n  a:\n    steps:\n      - uses: someorg/act@v1\n' });
  const rules = ruleSet(await infra.run(makeContext(root)));
  for (const r of ['infra/workflow-permissions', 'infra/pull-request-target', 'infra/workflow-pinning', 'infra/ci-no-security-scan']) assert.ok(rules.has(r), r);
});
