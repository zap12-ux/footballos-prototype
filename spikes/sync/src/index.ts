import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { verify, type LogEvent } from "./events.js";

export interface IngestStats { files: number; lines: number; inserted: number; duplicates: number; rejected: number; forks: number }
export interface Conflict { subject: string; heads: { author: string; hash: string; label: string }[] }

/** Disposable SQLite index over the JSONL folder. Source of truth is the folder. */
export class Index {
  db: Database.Database;
  constructor(path = ":memory:") {
    this.db = new Database(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS events(author TEXT, seq INTEGER, hash TEXT, ts INTEGER, type TEXT, subject TEXT, body TEXT, PRIMARY KEY(author, seq));
      CREATE UNIQUE INDEX IF NOT EXISTS events_hash ON events(hash);
      CREATE TABLE IF NOT EXISTS supersedes(hash TEXT, replaced TEXT, PRIMARY KEY(hash, replaced));
      CREATE TABLE IF NOT EXISTS forks(author TEXT, seq INTEGER, hash_a TEXT, hash_b TEXT, PRIMARY KEY(author, seq, hash_a, hash_b));
      CREATE INDEX IF NOT EXISTS events_subject ON events(subject, type);
    `);
  }
  /** Idempotent, order-independent: same event set => same tables, whatever the delivery order. */
  ingestLines(lines: string[], s: IngestStats) {
    const sel = this.db.prepare("SELECT hash FROM events WHERE author=? AND seq=?");
    const ins = this.db.prepare("INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?,?)");
    const sup = this.db.prepare("INSERT OR IGNORE INTO supersedes VALUES (?,?)");
    const fork = this.db.prepare("INSERT OR IGNORE INTO forks VALUES (?,?,?,?)");
    this.db.transaction(() => {
      for (const line of lines) {
        if (!line.trim()) continue;
        s.lines++;
        let e: LogEvent;
        try { e = JSON.parse(line); } catch { s.rejected++; continue; } // partial trailing write from a sync client
        if (!e || e.v !== 1 || typeof e.hash !== "string" || !verify(e)) { s.rejected++; continue; }
        const prior = sel.get(e.author, e.seq) as { hash: string } | undefined;
        if (prior) {
          if (prior.hash === e.hash) s.duplicates++;
          else { // same (author,seq), different content: surfaced, canonical hash order keeps convergence
            const [a, b] = [prior.hash, e.hash].sort();
            fork.run(e.author, e.seq, a, b); s.forks++;
          }
          continue;
        }
        if (ins.run(e.author, e.seq, e.hash, e.ts, e.type, e.subject, JSON.stringify(e.body)).changes) {
          s.inserted++;
          for (const r of e.supersedes) sup.run(e.hash, r);
        } else s.duplicates++;
      }
    })();
  }
  ingestFile(path: string, s: IngestStats) {
    this.ingestLines(readFileSync(path, "utf8").split("\n"), s);
    s.files++;
  }
  rebuild(folder: string): IngestStats {
    const s: IngestStats = { files: 0, lines: 0, inserted: 0, duplicates: 0, rejected: 0, forks: 0 };
    for (const f of readdirSync(folder).sort()) if (f.endsWith(".jsonl")) this.ingestFile(join(folder, f), s);
    return s;
  }
  /** Label decisions not superseded by any event. >1 distinct label among heads of a subject = conflict. */
  conflicts(): Conflict[] {
    const rows = this.db.prepare(`
      SELECT subject, author, hash, json_extract(body,'$.label') AS label FROM events e
      WHERE type='label_decision' AND hash NOT IN (SELECT replaced FROM supersedes)
        AND seq = (SELECT MAX(seq) FROM events x WHERE x.author=e.author AND x.subject=e.subject AND x.type='label_decision' AND x.hash NOT IN (SELECT replaced FROM supersedes))
      ORDER BY subject, author`).all() as { subject: string; author: string; hash: string; label: string }[];
    const by = new Map<string, Conflict["heads"]>();
    for (const r of rows) (by.get(r.subject) ?? by.set(r.subject, []).get(r.subject)!).push({ author: r.author, hash: r.hash, label: r.label });
    return [...by].filter(([, h]) => new Set(h.map((x) => x.label)).size > 1).map(([subject, heads]) => ({ subject, heads }));
  }
  /** Authors whose log has a seq gap (a late/missing file or lines). */
  gaps(): { author: string; have: number; max: number }[] {
    return this.db.prepare("SELECT author, COUNT(*) AS have, MAX(seq) AS max FROM events GROUP BY author HAVING have<>max").all() as never;
  }
  forks() { return this.db.prepare("SELECT * FROM forks ORDER BY author, seq").all(); }
  /** Deterministic dump for convergence comparison. */
  snapshot(): string {
    const q = (sql: string) => this.db.prepare(sql).all();
    return JSON.stringify({
      events: q("SELECT * FROM events ORDER BY author, seq"),
      supersedes: q("SELECT * FROM supersedes ORDER BY hash, replaced"),
      forks: q("SELECT * FROM forks ORDER BY author, seq, hash_a, hash_b"),
      conflicts: this.conflicts(), gaps: this.gaps(),
    });
  }
}
