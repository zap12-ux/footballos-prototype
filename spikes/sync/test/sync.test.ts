import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthorLog } from "../src/events.js";
import { Index, type IngestStats } from "../src/index.js";

const tmp = () => mkdtempSync(join(tmpdir(), "fos-sync-"));
const zero = (): IngestStats => ({ files: 0, lines: 0, inserted: 0, duplicates: 0, rejected: 0, forks: 0 });
let t = 1_700_000_000_000;
const clock = () => (t += 1000);

function twoAuthors(dir: string, n = 20) {
  const a = new AuthorLog(dir, "coachA", clock), b = new AuthorLog(dir, "coachB", clock);
  for (let i = 0; i < n; i++) {
    (i % 2 ? a : b).append("label_decision", `clip${i}`, { label: "inside-zone" });
    a.append("comment", `clip${i}`, { text: `c${i}` });
    b.append("annotation", `clip${i}`, { t: i, text: "note" });
  }
  return { a, b };
}
const lines = (dir: string, f: string) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean);

describe("convergence", () => {
  it("same state for any file order, shuffled lines and duplicate delivery", () => {
    const dir = tmp(); twoAuthors(dir);
    const base = new Index(); base.rebuild(dir);
    const all = [...lines(dir, "coachA.jsonl"), ...lines(dir, "coachB.jsonl")];
    for (let seed = 1; seed <= 10; seed++) {
      let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      const shuffled = [...all, ...all.slice(0, 15)].sort(() => rnd() - 0.5); // includes duplicates
      const idx = new Index(); const s = zero();
      // deliver in arbitrary chunks
      for (let i = 0; i < shuffled.length; i += 7) idx.ingestLines(shuffled.slice(i, i + 7), s);
      expect(idx.snapshot()).toBe(base.snapshot());
      expect(s.duplicates).toBe(15);
    }
  });
  it("late file: gap detected while missing, converges once it arrives", () => {
    const dir = tmp(); twoAuthors(dir, 10);
    const late = lines(dir, "coachB.jsonl");
    const idx = new Index(); const s = zero();
    idx.ingestLines(lines(dir, "coachA.jsonl"), s);
    idx.ingestLines(late.slice(5), s); // B's first 5 lines have not arrived yet
    expect(idx.gaps()).toEqual([{ author: "coachB", have: late.length - 5, max: late.length }]);
    idx.ingestLines(late.slice(0, 5), s);
    expect(idx.gaps()).toEqual([]);
    const ref = new Index(); ref.rebuild(dir);
    expect(idx.snapshot()).toBe(ref.snapshot());
  });
  it("partial trailing line (mid-sync write) is rejected, not fatal, and heals on next read", () => {
    const dir = tmp(); twoAuthors(dir, 5);
    const f = join(dir, "coachA.jsonl"), full = readFileSync(f, "utf8");
    writeFileSync(f, full.slice(0, full.length - 40));
    const idx = new Index(); const s = idx.rebuild(dir);
    expect(s.rejected).toBe(1);
    writeFileSync(f, full);
    idx.rebuild(dir);
    const ref = new Index(); ref.rebuild(dir);
    expect(idx.snapshot()).toBe(ref.snapshot());
  });
  it("tampered line (hash mismatch) is rejected", () => {
    const dir = tmp(); twoAuthors(dir, 3);
    const f = join(dir, "coachA.jsonl");
    writeFileSync(f, readFileSync(f, "utf8").replace("inside-zone", "power"));
    const s = new Index().rebuild(dir);
    expect(s.rejected).toBeGreaterThan(0);
  });
});

describe("conflicts", () => {
  it("same label decided differently by two authors is surfaced, order-independent, never overwritten", () => {
    const dir = tmp();
    const a = new AuthorLog(dir, "coachA", clock), b = new AuthorLog(dir, "coachB", clock);
    const ea = a.append("label_decision", "clipX", { label: "inside-zone" });
    const eb = b.append("label_decision", "clipX", { label: "power" });
    b.append("label_decision", "clipY", { label: "power" }); a.append("label_decision", "clipY", { label: "power" }); // agreement: no conflict
    const i1 = new Index(); i1.rebuild(dir);
    const c = i1.conflicts();
    expect(c).toHaveLength(1);
    expect(c[0].subject).toBe("clipX");
    expect(c[0].heads.map((h) => h.label).sort()).toEqual(["inside-zone", "power"]);
    // both decisions still stored
    expect(i1.db.prepare("SELECT COUNT(*) n FROM events WHERE subject='clipX'").get()).toEqual({ n: 2 });
    // explicit resolution supersedes both
    a.append("label_decision", "clipX", { label: "power" }, [ea.hash, eb.hash]);
    const i2 = new Index(); i2.rebuild(dir);
    expect(i2.conflicts()).toHaveLength(0);
  });
  it("one author revising own label is not a conflict", () => {
    const dir = tmp(); const a = new AuthorLog(dir, "coachA", clock);
    a.append("label_decision", "c", { label: "x" }); a.append("label_decision", "c", { label: "y" });
    const i = new Index(); i.rebuild(dir);
    expect(i.conflicts()).toHaveLength(0);
  });
  it("same (author,seq) with different content (restored device) is surfaced as a fork, order-independent", () => {
    const d1 = tmp(), d2 = tmp();
    new AuthorLog(d1, "coachA", clock).append("comment", "c", { text: "one" });
    new AuthorLog(d2, "coachA", clock).append("comment", "c", { text: "two" });
    writeFileSync(join(d1, "coachA-restored.jsonl"), readFileSync(join(d2, "coachA.jsonl")));
    const i1 = new Index(); const s1 = i1.rebuild(d1);
    expect(s1.forks).toBe(1);
    expect(i1.forks()).toHaveLength(1);
    // reverse arrival order converges to the same fork record
    const i2 = new Index(); const s2 = { ...zero() };
    i2.ingestLines(lines(d1, "coachA-restored.jsonl"), s2); i2.ingestLines(lines(d1, "coachA.jsonl"), s2);
    expect(i2.snapshot().includes('"forks":[{')).toBe(true);
    expect(i2.forks()).toEqual(i1.forks());
  });
});
