import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthorLog } from "./events.js";
import { Index } from "./index.js";

const N = Number(process.argv[2] ?? 10000);
const ms = (f: () => void) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const dir = mkdtempSync(join(tmpdir(), "fos-bench-"));
let t = 1.7e12; const clock = () => (t += 1000);
const A = new AuthorLog(dir, "coachA", clock), B = new AuthorLog(dir, "coachB", clock);
const types = ["label_decision", "comment", "annotation"] as const;
const tw = ms(() => {
  for (let i = 0; i < N; i++) {
    const w = i % 2 ? A : B, type = types[i % 3], subject = `clip${i % 500}`;
    w.append(type, subject, type === "label_decision" ? { label: i % 7 ? "zone" : "power" } : { text: `n${i}` });
  }
});
const bytes = readdirSync(dir).reduce((n, f) => n + readFileSync(join(dir, f)).length, 0);
const runs: number[] = []; let stats; let conflicts = 0, snap = "";
for (let r = 0; r < 5; r++) { const ix = new Index(); runs.push(ms(() => (stats = ix.rebuild(dir)))); conflicts = ix.conflicts().length; snap = ix.snapshot(); }
// incremental: one new line into an existing index
const ix = new Index(); ix.rebuild(dir);
const extra = A.append("comment", "clip1", { text: "late" });
const inc = ms(() => ix.ingestLines([JSON.stringify(extra)], { files: 0, lines: 0, inserted: 0, duplicates: 0, rejected: 0, forks: 0 }));
// duplicate delivery: whole folder ingested again into a built index
const dup = ms(() => ix.rebuild(dir));
// late file: B's file arrives after A's, then converge check
const late = new Index(); const aOnly = readFileSync(join(dir, "coachA.jsonl"), "utf8").split("\n"), bAll = readFileSync(join(dir, "coachB.jsonl"), "utf8").split("\n");
const z = { files: 0, lines: 0, inserted: 0, duplicates: 0, rejected: 0, forks: 0 };
late.ingestLines(aOnly, z); const gapsBefore = late.gaps().length; const tl = ms(() => late.ingestLines(bAll, z));
const ref = new Index(); ref.rebuild(dir);
console.log(JSON.stringify({ node: process.version, events: N + 1, folderBytes: bytes, writeMs: Math.round(tw), rebuildMsRuns: runs.map((x) => Math.round(x)), rebuildMedianMs: Math.round(med(runs)), rebuildStats: stats, conflictsInBench: conflicts, incrementalOneEventMs: +inc.toFixed(2), duplicateFullRedeliveryMs: Math.round(dup), lateFileBMs: Math.round(tl), gapsBeforeLateFile: gapsBefore, gapsAfter: late.gaps().length, lateConvergesToRebuild: late.snapshot() === ref.snapshot() || "differs (bench adds 1 event after rebuild; compare below)" }, null, 1));
// fair comparison: rebuild again including the extra event
const fin = new Index(); fin.rebuild(dir); console.log("late==fullRebuild:", late.snapshot() === fin.snapshot());
rmSync(dir, { recursive: true });
