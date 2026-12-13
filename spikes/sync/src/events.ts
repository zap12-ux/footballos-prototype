import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** Draft event schema (proposal only; real schema would live in packages/contracts). */
export type EventType = "label_decision" | "comment" | "annotation";
export interface EventBody {
  /** label_decision: {label}; comment: {text}; annotation: {t, text}. */
  [k: string]: string | number;
}
export interface EventCore {
  v: 1;
  author: string;
  seq: number; // per-author, starts at 1, gap-free
  ts: number; // author clock, ms; advisory only, never used for authority
  type: EventType;
  subject: string; // clip/play id the event is about
  supersedes: string[]; // hashes of earlier decisions this one explicitly replaces
  body: EventBody;
}
export interface LogEvent extends EventCore {
  hash: string;
}

export function canonical(core: EventCore): string {
  const sort = (o: unknown): unknown =>
    Array.isArray(o) ? o.map(sort)
    : o && typeof o === "object"
      ? Object.fromEntries(Object.entries(o as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sort(v)]))
      : o;
  return JSON.stringify(sort(core));
}
export const hashOf = (core: EventCore) => createHash("sha256").update(canonical(core)).digest("hex");

export function verify(e: LogEvent): boolean {
  const { hash, ...core } = e;
  return hashOf(core as EventCore) === hash;
}

/** One writer per author file: <folder>/<author>.jsonl, append-only. */
export class AuthorLog {
  seq = 0;
  private file: string;
  constructor(folder: string, readonly author: string, private clock: () => number = Date.now) {
    mkdirSync(folder, { recursive: true });
    this.file = join(folder, `${author}.jsonl`);
  }
  append(type: EventType, subject: string, body: EventBody, supersedes: string[] = []): LogEvent {
    const core: EventCore = { v: 1, author: this.author, seq: ++this.seq, ts: this.clock(), type, subject, supersedes, body };
    const e: LogEvent = { ...core, hash: hashOf(core) };
    appendFileSync(this.file, JSON.stringify(e) + "\n");
    return e;
  }
}
