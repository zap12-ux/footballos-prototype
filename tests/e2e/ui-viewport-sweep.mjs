// UI viewport sweep: signs in through the real UI and checks every workspace route at four widths for
// horizontal overflow, small tap targets (<=960px) and axe-core violations. Usage: npm run e2e:ui
// Needs playwright-core installed OUTSIDE the repo: FOS_PLAYWRIGHT_DIR=/some/scratch (npm i playwright-core there).
// Seeds the workspace through the API first (tests/e2e/sweep-seed.mjs; no model needed), so pages render with content.
// Fresh throwaway data dir, API on 8792, Vite on 5178; throwaway credentials live in memory only.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { totp } from './b6-lib.mjs';
import { seedWorkspace } from './sweep-seed.mjs';

const pwDir = process.env.FOS_PLAYWRIGHT_DIR;
if (!pwDir) {
  console.error('FOS_PLAYWRIGHT_DIR is not set.\nSetup: mkdir -p /tmp/fos-pw && (cd /tmp/fos-pw && npm init -y && npm i playwright-core)\nThen: FOS_PLAYWRIGHT_DIR=/tmp/fos-pw npm run e2e:ui\n(Chrome: FOS_CHROME, else the macOS app bundle, else /usr/bin/google-chrome; do not add playwright to this repo.)');
  process.exit(2);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { chromium } = createRequire(path.join(path.resolve(pwDir), 'x.js'))('playwright-core');
const axeSource = fs.readFileSync(path.join(root, 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');

const API_PORT = 8792, WEB_PORT = 5178;
const WEB = `http://127.0.0.1:${WEB_PORT}`, API_URL = `http://127.0.0.1:${API_PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fos-ui-sweep-'));
const email = 'sweep.coach@example.test';
const password = randomBytes(18).toString('base64url');
const env = { ...process.env, NODE_ENV: 'development', FOOTBALLOS_ENV: 'development', FOOTBALLOS_DATA_DIR: dataDir, PORT: String(API_PORT), HOST: '127.0.0.1', PUBLIC_ORIGIN: WEB, FOOTBALLOS_ENV_FILE: path.join(dataDir, 'none.env'), WORKER_INLINE: 'true', WORKER_CONCURRENCY: '1', VITE_API_PROXY_TARGET: API_URL };
const tsx = path.join(root, 'node_modules', '.bin', 'tsx');
const children = [];
function stopAll() { for (const c of children) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* gone */ } } }
process.on('exit', stopAll);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { stopAll(); process.exit(130); });
function start(cmd, args, cwd, tag) {
  const c = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  c.tail = '';
  for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { c.tail = (c.tail + d).slice(-1500); });
  c.tag = tag; children.push(c);
  return c;
}
async function waitUp(url, c, ms = 60000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* not yet */ }
    if (c.exitCode !== null) throw new Error(`${c.tag} exited early: ${c.tail}`);
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`${c.tag} did not start: ${c.tail}`);
}

const results = [];
let code = 0;
try {
  // 1. bootstrap: migrate, then create team + head coach (non-interactive version of bootstrap.ts)
  const apiDir = path.join(root, 'apps', 'api');
  const mig = spawnSync(tsx, ['--tsconfig', 'tsconfig.tsx.json', 'src/scripts/migrate.ts'], { cwd: apiDir, env, encoding: 'utf8' });
  if (mig.status !== 0) throw new Error('migrate failed: ' + (mig.stderr || mig.stdout).slice(-600));
  const seed = `await (async()=>{const {buildContext}=await import('./src/bootstrap-context.ts');const {loadConfig}=await import('./src/config.ts');
const {createUser}=await import('./src/services/users.ts');const {addMembership,createTeam}=await import('./src/services/teams.ts');
const {ctx,close}=buildContext({config:loadConfig()});
const team=createTeam(ctx,{name:'Sweep Test Team',shortName:'SWP',level:'high_school',environmentKind:'demo',timezone:'America/New_York'});
const user=await createUser(ctx,{email:process.env.SWEEP_EMAIL,displayName:'Sweep Coach',password:process.env.SWEEP_PW});
addMembership(ctx,{teamId:team.id,userId:user.id,role:'head_coach',units:['offense','defense','special_teams'],title:'Head Coach'});close();})().catch(e=>{console.error(e.message);process.exit(1)})`;
  const sd = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', seed], { cwd: apiDir, env: { ...env, TSX_TSCONFIG_PATH: path.join(apiDir, 'tsconfig.tsx.json'), SWEEP_EMAIL: email, SWEEP_PW: password }, encoding: 'utf8' });
  if (sd.status !== 0) throw new Error('bootstrap failed: ' + (sd.stderr || sd.stdout).slice(-600));

  // 2. servers
  const api = start(tsx, ['--tsconfig', 'tsconfig.tsx.json', 'src/server.ts'], apiDir, 'api');
  await waitUp(`${API_URL}/api/v1/auth/me`, api);
  const vite = start(path.join(root, 'node_modules', '.bin', 'vite'), ['--port', String(WEB_PORT), '--strictPort', '--host', '127.0.0.1'], path.join(root, 'apps', 'web'), 'vite');
  await waitUp(WEB + '/', vite);

  // MFA is mandatory for head coaches: enroll through the API (secret kept in memory), then sign in via the UI.
  let cookie = '';
  const call = async (p, body) => {
    const r = await fetch(API_URL + '/api/v1' + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: WEB, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((s) => s.split(';')[0]).join('; ');
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const si = await call('/auth/sign-in', { email, password });
  if (si.status !== 200) throw new Error('API sign-in failed ' + si.status + ' ' + JSON.stringify(si.body?.error?.code));
  const setup = await call('/auth/mfa/setup');
  if (setup.status !== 200) throw new Error('mfa setup failed ' + setup.status);
  const secret = setup.body.secret;
  if ((await call('/auth/mfa/verify', { code: totp(secret) })).status !== 200) throw new Error('mfa enroll failed');

  // 2b. seed content through the API (team, staff, film with labeled plays, approved plan, playbook document)
  const seeded = await seedWorkspace({ cookieHeader: cookie });

  // 3. browser
  const chromePath = process.env.FOS_CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  await page.goto(WEB + '/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Code').waitFor({ timeout: 15000 });
  // wait for a fresh TOTP window if close to the boundary so the code is not already used
  await page.getByLabel('Code').fill(totp(secret, Date.now() + 30000));
  await page.getByRole('button', { name: 'Verify' }).click();
  await page.waitForURL(/\/app/, { timeout: 20000 });

  const routes = ['/app', '/app/schedule', '/app/film', '/app/scouting', '/app/plans', '/app/playbook', '/app/personnel', '/app/staff', '/app/settings', `/app/film/${seeded.assetId}`];
  const sizes = [[1280, 860], [1024, 768], [768, 1024], [375, 812]];
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    for (const route of routes) {
      await page.goto(WEB + route, { waitUntil: 'networkidle' });
      await page.waitForTimeout(400);
      if (!new URL(page.url()).pathname.startsWith('/app')) { results.push({ route, width: w, error: 'redirected to ' + new URL(page.url()).pathname }); continue; }
      // The film page must render the seeded label table (not an empty or error state) at every width.
      let labelRows = null;
      if (route.startsWith('/app/film/')) {
        labelRows = await page.locator('table.review-table tbody tr').count();
        const shown = labelRows > 0 && await page.locator('table.review-table').first().isVisible();
        if (labelRows < 3 || !shown) { results.push({ route, width: w, error: `label table not visible with seeded plays (rows: ${labelRows})` }); continue; }
      }
      const m = await page.evaluate(({ w }) => {
        const de = document.documentElement;
        const small = [];
        if (w <= 960) {
          for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
            if (el.matches('button.link')) continue;
            // Links inside running text are exempt from the target-size rule (WCAG 2.5.8, inline exception).
            if (el.tagName === 'A' && !el.classList.contains('btn') && el.parentElement && getComputedStyle(el).display === 'inline'
              && (el.parentElement.textContent || '').trim().length > (el.textContent || '').trim().length) continue;
            const cs = getComputedStyle(el), r = el.getBoundingClientRect();
            if (cs.display === 'none' || cs.visibility === 'hidden' || (r.width === 0 && r.height === 0)) continue;
            if (r.width <= 1 || r.height <= 1 || r.bottom <= 0 || r.right <= 0) continue; // visually hidden (skip links, sr-only)
            if (r.height < 40) small.push((el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30));
          }
        }
        const head = document.querySelector('.ws-header');
        return { overflow: de.scrollWidth > de.clientWidth, scrollWidth: de.scrollWidth, clientWidth: de.clientWidth, small, headerHeight: head ? Math.round(head.getBoundingClientRect().height) : null };
      }, { w });
      await page.evaluate(axeSource);
      const ax = await page.evaluate(() => axe.run(document, { resultTypes: ['violations'] }));
      const violations = ax.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      const row = { route, width: w, labelRows, overflow: m.overflow, scrollWidth: m.scrollWidth, clientWidth: m.clientWidth, headerHeight: m.headerHeight, smallTargets: m.small.length, smallSample: m.small.slice(0, 4), axe: violations };
      results.push(row);
      console.log(JSON.stringify(row));
    }
  }
  await browser.close();

  // 6. summary
  const ok = results.filter((r) => !r.error);
  const overflows = ok.filter((r) => r.overflow);
  const serious = ok.flatMap((r) => r.axe.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ ...v, route: r.route, width: r.width })));
  const byRule = {};
  for (const r of ok) for (const v of r.axe) (byRule[`${v.id} (${v.impact})`] ??= []).push(`${r.route}@${r.width}`);
  console.log('\n=== SUMMARY ===');
  for (const r of results.filter((x) => x.error)) console.log(`  error ${r.route}@${r.width}: ${r.error}`);
  console.log(`pages checked: ${ok.length}/${routes.length * sizes.length}; errors: ${results.length - ok.length}`);
  console.log(`horizontal overflow: ${overflows.length}${overflows.map((r) => `\n  ${r.route}@${r.width} ${r.scrollWidth}>${r.clientWidth}`).join('')}`);
  console.log(`pages with small tap targets: ${ok.filter((r) => r.smallTargets).length}, total elements: ${ok.reduce((a, r) => a + r.smallTargets, 0)}`);
  for (const [k, v] of Object.entries(byRule)) console.log(`axe ${k}: ${v.length} page/widths: ${v.join(', ')}`);
  console.log(`serious/critical axe violations: ${serious.length}`);
  if (overflows.length || serious.length || ok.some((r) => r.smallTargets) || results.length !== ok.length) code = 1;
} catch (e) {
  console.error('sweep failed:', e instanceof Error ? e.message : e);
  code = 3;
} finally {
  stopAll();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(code);
