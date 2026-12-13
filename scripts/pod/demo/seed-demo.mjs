// Run ON THE POD after serve-demo.sh, from the repo root with the demo env loaded:
//   set -a; . /workspace/fos-demo.env; set +a; node scripts/pod/demo/seed-demo.mjs
// Creates the demo team, a head coach for the owner (MFA enrolled by this script) and one shared
// position-coach login for classmates, then seeds the workspace with the anonymized fixtures
// (tests/e2e/sweep-seed.mjs). Credentials are written to $FOOTBALLOS_DATA_DIR/DEMO_ACCESS.txt on the
// pod only; nothing is printed except the shared classmate login. Idempotent-ish: refuses to run twice.
import { spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const apiDir = path.join(root, 'apps', 'api');
const dataDir = process.env.FOOTBALLOS_DATA_DIR || '/workspace/fos-data';
const ORIGIN = process.env.PUBLIC_ORIGIN;
const API = `http://127.0.0.1:${process.env.PORT || 8787}`;
process.env.FOS_URL = API; // b6-lib reads this at import time
const marker = path.join(dataDir, 'DEMO_ACCESS.txt');
if (fs.existsSync(marker)) { console.error(`already seeded: ${marker} exists`); process.exit(2); }

const pw = () => randomBytes(9).toString('base64url').replace(/[-_]/g, 'x') + '-fos';
const owner = { email: 'headcoach@riverside-demo.test', password: pw() };
const shared = { email: 'coach@riverside-demo.test', password: 'Riverside-Demo-2026' };

function totp(secretB32, at = Date.now()) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; const bytes = [];
  for (const ch of secretB32.replace(/=+$/, '').toUpperCase()) bits += A.indexOf(ch).toString(2).padStart(5, '0');
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const o = h[19] & 0xf;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}

const seed = `const{buildContext}=await import('./src/bootstrap-context.ts');const{loadConfig}=await import('./src/config.ts');const{ctx,close}=buildContext({config:loadConfig()});
const{createUser}=await import('./src/services/users.ts');const{addMembership,createTeam}=await import('./src/services/teams.ts');
const team=createTeam(ctx,{name:'Riverside Demo HS',shortName:'RDH',level:'high_school',environmentKind:'demo',timezone:'America/New_York'});
const hc=await createUser(ctx,{email:process.env.O_EMAIL,displayName:'Head Coach (owner)',password:process.env.O_PW});
addMembership(ctx,{teamId:team.id,userId:hc.id,role:'head_coach',units:['offense','defense','special_teams'],title:'Head Coach'});
const pc=await createUser(ctx,{email:process.env.S_EMAIL,displayName:'Guest Coach (MPIM 6750)',password:process.env.S_PW});
addMembership(ctx,{teamId:team.id,userId:pc.id,role:'position_coach',units:['offense','defense','special_teams'],title:'Position Coach'});
close();console.log('team',team.id);`;
const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', seed], { cwd: apiDir, encoding: 'utf8', env: { ...process.env, TSX_TSCONFIG_PATH: path.join(apiDir, 'tsconfig.tsx.json'), O_EMAIL: owner.email, O_PW: owner.password, S_EMAIL: shared.email, S_PW: shared.password } });
if (r.status !== 0) { console.error('user seed failed:', (r.stderr || r.stdout).slice(-800)); process.exit(1); }

let cookie = '';
const call = async (p, body) => {
  const res = await fetch(API + '/api/v1' + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body ?? {}) });
  const sc = res.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((s) => s.split(';')[0]).join('; ');
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
if ((await call('/auth/sign-in', owner)).status !== 200) throw new Error('owner sign-in failed');
const setup = await call('/auth/mfa/setup'); const secret = setup.body.secret;
const verify = await call('/auth/mfa/verify', { code: totp(secret) });
if (verify.status !== 200) throw new Error('mfa enroll failed ' + JSON.stringify(verify.body));
const { seedWorkspace } = await import(path.join(root, 'tests', 'e2e', 'sweep-seed.mjs'));
const seeded = await seedWorkspace({ cookieHeader: cookie, log: (...a) => console.log('seed:', ...a) });

fs.writeFileSync(marker, [
  `FootballOS demo on ${ORIGIN}  (created ${new Date().toISOString()})`,
  '', 'OWNER (head coach, MFA enrolled):', `  email: ${owner.email}`, `  password: ${owner.password}`, `  TOTP secret (add to an authenticator app): ${secret}`,
  `  recovery codes: ${(verify.body.recoveryCodes || []).join(' ')}`,
  '', 'SHARED CLASSMATE LOGIN (position coach, no MFA):', `  email: ${shared.email}`, `  password: ${shared.password}`,
  '', `seeded: ${JSON.stringify(seeded)}`, '',
].join('\n'), { mode: 0o600 });
console.log('seeded', seeded);
console.log(`shared login -> ${shared.email} / ${shared.password}`);
console.log(`owner credentials written to ${marker} (pod only)`);
