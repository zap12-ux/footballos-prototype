import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { finding, isSrc, lineAt, lineText } from '../util.mjs';

export const id = 'efficiency';
export const RULES = {
  'eff/large-file': 'Source files large enough to resist review and testing',
  'eff/sync-io-in-api': 'Synchronous file or process calls in request/service code',
  'eff/query-in-loop': 'Database reads inside loops (N+1 candidates)',
  'eff/unindexed-filter': 'Queries whose WHERE filters no indexed column of a table',
  'eff/large-bundle': 'Built web chunks over 600 KB',
  'eff/large-tracked-binary': 'Tracked files over 5 MB',
};

function loopBodies(text) {
  const out = [];
  for (const m of text.matchAll(/\b(?:for|while)\s*\(/g)) {
    const open = text.indexOf('{', m.index);
    if (open < 0 || open - m.index > 200) continue;
    let depth = 0;
    for (let i = open; i < Math.min(text.length, open + 4000); i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) { out.push({ index: m.index, body: text.slice(open, i) }); break; }
    }
  }
  return out;
}

/** Body of the call whose '(' is at `open`, bounded; null if unbalanced. */
function callBody(text, open, max = 800) {
  let depth = 0;
  for (let i = open; i < Math.min(text.length, open + max); i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/** Drizzle schema -> Map(tableConst -> { cols:Set, lead:Set }); `lead` = columns that lead an index, PK or unique. */
export function parseSchema(text) {
  const tables = new Map();
  const starts = [...text.matchAll(/export const (\w+)\s*=\s*sqliteTable\(/g)];
  starts.forEach((m, i) => {
    const seg = text.slice(m.index, starts[i + 1]?.index ?? text.length);
    const cols = new Set();
    const lead = new Set();
    for (const line of seg.split('\n')) {
      const c = /^\s{2}(\w+):\s*(?:text|integer|real|blob)\(/.exec(line);
      if (c) { cols.add(c[1]); if (/\.(?:primaryKey|unique)\(/.test(line)) lead.add(c[1]); }
    }
    for (const im of seg.matchAll(/(?:uniqueIndex|index)\(\s*'[^']*'\s*\)\s*\.on\(\s*t\.(\w+)/g)) lead.add(im[1]);
    for (const pk of seg.matchAll(/primaryKey\(\s*\{\s*columns:\s*\[\s*t\.(\w+)/g)) lead.add(pk[1]);
    tables.set(m[1], { cols, lead });
  });
  return tables;
}

export async function run(ctx) {
  const findings = [];
  const skipped = {};
  const notes = [];
  const metrics = {};
  const files = ctx.files.filter(isSrc);

  for (const p of files) {
    const text = ctx.read(p);
    if (!text) continue;
    const n = text.split('\n').length;
    if (n > 800) findings.push(finding({ rule: 'eff/large-file', category: 'deficiency', severity: n > 1200 ? 'medium' : 'low', confidence: 'high', path: p, key: p, title: `${p} is ${n} lines`, description: 'Very large modules are hard to review and test and attract merge conflicts when several agents edit in parallel.', recommendation: 'Split along responsibilities; keep each module under about 500 lines.', verify: `${p} is under 800 lines.` }));

    if (/^apps\/api\/src\/(routes|services)\//.test(p)) {
      const hits = [...text.matchAll(/\b(?:readFileSync|writeFileSync|readdirSync|statSync|existsSync|copyFileSync|rmSync|execSync|spawnSync)\s*\(/g)];
      if (hits.length) {
        const line = lineAt(text, hits[0].index);
        findings.push(finding({ rule: 'eff/sync-io-in-api', category: 'efficiency', severity: 'low', confidence: 'medium', impact: 'low', effort: 'low', path: p, line, key: p, excerpt: lineText(text, line), title: `${hits.length} synchronous I/O call(s) in ${p}`, description: 'Sync file or process calls block the Node event loop for every client while they run. Short local reads are tolerable; media, ffmpeg or large files are not.', recommendation: 'Use fs/promises or move the work to the job worker.', verify: 'No *Sync calls in request-path code, or each is documented as startup-only.' }));
      }
      const loops = loopBodies(text).filter((l) => /\.select\s*\(|\.prepare\([^)]*\)\s*\.(?:get|all)\b|\bdb\.query/.test(l.body));
      if (loops.length) {
        const line = lineAt(text, loops[0].index);
        findings.push(finding({ rule: 'eff/query-in-loop', category: 'efficiency', severity: 'low', confidence: 'low', impact: 'low', effort: 'medium', path: p, line, key: p, excerpt: lineText(text, line), title: `${loops.length} loop(s) in ${p} read from the database per iteration`, description: 'One query per item grows linearly with roster, film and segment counts. Candidate only: the loop may be bounded and small.', recommendation: 'Batch with an inArray/IN query or a join, then group in memory.', verify: 'Query count for the endpoint stays constant as rows grow (log the statements in a test).' }));
      }
    }
  }

  const schemaPath = 'apps/api/src/db/schema.ts';
  const schemaText = ctx.exists(schemaPath) ? ctx.read(schemaPath) : null;
  if (!schemaText) skipped['eff/unindexed-filter'] = `${schemaPath} not found or unreadable`;
  else {
    const tables = parseSchema(schemaText);
    metrics['db.tables'] = tables.size;
    metrics['db.indexed_leading_columns'] = [...tables.values()].reduce((n, t) => n + t.lead.size, 0);
    const groups = new Map();
    let clauses = 0;
    for (const p of files.filter((f) => /^apps\/api\/src\/(services|routes)\//.test(f))) {
      const text = ctx.read(p);
      if (!text) continue;
      for (const m of text.matchAll(/\.where\(/g)) {
        const body = callBody(text, m.index + m[0].length - 1);
        if (!body) continue;
        const perTable = new Map();
        for (const r of body.matchAll(/\b(\w+)\.(\w+)\b/g)) {
          const t = tables.get(r[1]);
          if (t?.cols.has(r[2])) (perTable.get(r[1]) ?? perTable.set(r[1], new Set()).get(r[1])).add(r[2]);
        }
        for (const [table, used] of perTable) {
          clauses++;
          const t = tables.get(table);
          if ([...used].some((c) => t.lead.has(c))) continue;
          const line = lineAt(text, m.index);
          const g = groups.get(table) ?? { table, uses: [] };
          g.uses.push({ cols: [...used].sort(), site: `${p}:${line}` });
          groups.set(table, g);
        }
      }
    }
    metrics['db.where_clauses_checked'] = clauses;
    for (const [table, g] of groups) {
      const first = g.uses[0];
      const [path, line] = [first.site.replace(/:\d+$/, ''), Number(first.site.split(':').pop())];
      const colSets = [...new Set(g.uses.map((u) => u.cols.join('+')))];
      const lead = [...new Set(g.uses.flatMap((u) => u.cols))][0];
      findings.push(finding({ rule: 'eff/unindexed-filter', category: 'efficiency', severity: 'low', confidence: 'medium', impact: 'low', effort: 'medium', path, line, key: table, excerpt: lineText(ctx.read(path), line), title: `${table} is filtered by ${colSets.join(', ')} with no index leading on those columns (${g.uses.length} site${g.uses.length > 1 ? 's' : ''})`, description: `SQLite scans the whole ${table} table for these WHERE clauses. Sites: ${g.uses.slice(0, 4).map((u) => `${u.site} (${u.cols.join('+')})`).join(', ')}. Static analysis only; for a staff-sized dataset (thousands of rows) the cost is small today and grows with film volume. Confirm with EXPLAIN QUERY PLAN before acting.`, recommendation: `Add an index on ${table} leading on ${lead} (schema.ts plus a migration), after confirming with EXPLAIN QUERY PLAN.`, verify: `EXPLAIN QUERY PLAN for the query shows SEARCH ... USING INDEX, not SCAN ${table}.`, metric: 'db.indexed_leading_columns' }));
    }
    notes.push(`checked ${clauses} table filters against ${tables.size} tables`);
  }

  const assets = join(ctx.root, 'apps/web/dist/assets');
  try {
    const sizes = readdirSync(assets).filter((x) => x.endsWith('.js')).map((f) => ({ f, size: statSync(join(assets, f)).size }));
    metrics['web.bundle_js_files'] = sizes.length;
    metrics['web.bundle_js_kb_total'] = Math.round(sizes.reduce((n, s) => n + s.size, 0) / 1024);
    metrics['web.bundle_js_kb_largest'] = Math.round(Math.max(0, ...sizes.map((s) => s.size)) / 1024);
    for (const { f, size } of sizes) {
      if (size > 600 * 1024) findings.push(finding({ rule: 'eff/large-bundle', category: 'efficiency', severity: 'medium', confidence: 'high', impact: 'medium', effort: 'medium', path: `apps/web/dist/assets/${f}`, key: f.replace(/-[\w]{6,}\./, '.'), title: `Web chunk ${f} is ${(size / 1024).toFixed(0)} KB`, description: 'Large chunks slow first load, noticeably on tablets and sideline Wi-Fi, the primary devices.', recommendation: 'Code-split routes with dynamic import and check what dominates the chunk with a bundle visualizer.', verify: 'Rebuild: no chunk over 600 KB.', metric: 'web.bundle_js_kb_largest' }));
    }
  } catch {
    skipped['eff/large-bundle'] = 'apps/web/dist not built; run npm run build -w apps/web first';
  }

  let bytes = 0;
  for (const p of ctx.files) {
    const size = ctx.size(p);
    bytes += size;
    if (size > 5 * 1024 * 1024) findings.push(finding({ rule: 'eff/large-tracked-binary', category: 'efficiency', severity: size > 25 * 1024 * 1024 ? 'medium' : 'low', confidence: 'high', impact: 'low', effort: 'medium', path: p, key: p, title: `${p} is ${(size / 1048576).toFixed(1)} MB and would be committed`, description: 'Large binaries bloat every clone and cannot be removed from history cheaply.', recommendation: 'Use Git LFS or a download step for fixtures.', verify: 'File is under 5 MB or stored outside git.', metric: 'repo.tracked_mb' }));
  }
  metrics['repo.tracked_mb'] = Math.round((bytes / 1048576) * 10) / 10;
  return { findings, skipped, notes, metrics };
}
