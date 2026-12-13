# ADR 0001: v2 sync architecture (R0 spike)

Status: proposed (spike evidence only; not yet reviewed by the group). Date: 2026-12-13.

## Context
The v2 design promises shared-folder collaboration with no accounts; the current product repo is server-based with accounts. Options: **A** local engine + append-only per-author event logs in a shared (synced) folder, with a rebuildable SQLite index; **B** keep the server and accounts; **C** hybrid (details in `deliverables/footballos_v2_backlog/FootballOS_v2_product_backlog.md`). The spike (`spikes/sync/`) tests only whether A can back the collaboration claims. It does not test auth, UI, video files, or a real sync client.

## What was built
- Draft event schema (proposal only, `spikes/sync/src/events.ts`): `{v, author, seq, ts, type: label_decision|comment|annotation, subject, supersedes[], body, hash}`. `hash` = SHA-256 of the canonical JSON of all other fields; `seq` is per-author and gap-free; `ts` is advisory and never decides anything.
- One file per author (`<author>.jsonl`, single writer, append-only), so a sync client never has to merge a file.
- SQLite index (`src/index.ts`): `INSERT OR IGNORE` keyed on (author, seq) and on hash; lines failing JSON parse or hash verification are rejected and counted; a (author, seq) collision with different content is recorded as a **fork**; seq gaps are reported per author.
- Conflict rule: each author's latest un-superseded `label_decision` per subject is a head; two heads with different labels = conflict, surfaced by `conflicts()`. Nothing is overwritten; a new decision whose `supersedes` lists both hashes resolves it. One author revising their own label is not a conflict.

## Measurements
Hardware: Intel i5-8257U 1.4 GHz laptop, Node v25.9.0, better-sqlite3, local SSD, in-memory index. Command: `npx tsx spikes/sync/src/bench.ts <N>`. Two authors, 3 event types, ~210 bytes per event.

| Measure | Result |
|---|---|
| Index rebuild, 10,001 events (2.1 MB, 2 files), 5 runs | 403-476 ms, median 443 ms |
| Index rebuild, 50,000 events (10.6 MB), median of 5 | 2,556 ms |
| Ingest 1 new event into a built index (10k / 50k) | 0.40 ms / 0.51 ms |
| Whole folder redelivered into a built 10k index (all duplicates) | 273 ms, 0 rows added, state unchanged |
| Late file: author A ingested, B's 5,000 lines arrive after | 189 ms, state identical to a full rebuild |
| Log write (append, one `appendFileSync` per event) 10,001 events | 1,700 ms (~0.17 ms/event) |

Test results (`npm test` in `spikes/sync`, 7 tests, all pass): identical snapshot across 10 shuffled, chunked, duplicate-injected deliveries (15 duplicates each, all counted); late partial log shows a per-author gap, then converges; truncated trailing line rejected and healed on next read; tampered line rejected; same-label conflict surfaced and resolvable by superseding; self-revision not flagged; (author, seq) fork surfaced identically in either arrival order.

Not measured: a real sync client (Dropbox/iCloud/Drive/SMB), conflicted-copy filenames, clock skew, file locking, disk-backed index, multi-GB video sync, phones/tablets. The bench dataset produced no conflicts (each subject was written by one author); conflicts were exercised only in unit tests.

## Findings that constrain the design
1. A missing author file cannot be detected from the data alone: gaps are visible only within a log that has arrived. Needs a per-author manifest (last seq + hash) or a roster, otherwise "everyone is in sync" cannot be claimed.
2. Tamper evidence here is per event only; no hash chain, so a deleted middle line shows as a gap but a rewritten whole file does not. Fine for coaches, not an audit trail.
3. Truncated lines from in-flight syncs are an expected case and are handled; the index must be rebuilt or re-read, never trusted as final.
4. "Never overwrite silently" is achievable for label conflicts; it relies on authors being honest about their id (one id per person per device, or forks appear).

## Recommendation
**Option A for the R0 collaboration claim, scoped to labels, comments and annotations; keep B's server for AI jobs and media until a real sync client is tested.** On the measured evidence the event-log/index design converges under reordering, duplication and late files at 10k events in under half a second, with no server needed for the data model. It does not yet support the product claim "no accounts / uploads nothing", because no real folder-sync service, video handling or identity setup was tested.

What would change this:
- **Open risk, untested: no real sync client was tested.** Everything above is simulated on one machine. A real folder-sync service (iCloud, Dropbox, Drive, SMB) with two devices may deliver conflicted copies, partial files or long delays that the tests did not model; if it does, move toward C or B. This must be tested before any "no accounts / shared folder" claim is carried into the product.
- Staff cannot reliably share one folder across tablets (schools, school-managed devices); then B.
- Rebuild time matters at real scale: ~51 us/event measured, so 1M events would be ~51 s extrapolated (not measured); persist the index and ingest incrementally (0.4-0.5 ms/event measured).
- Need for audit, per-role permissions or revocation: logs in a shared folder cannot enforce them; B or C.

## Next steps (not done here)
Test with one real sync service and two real devices (not done; a two-Mac iCloud test was planned and cancelled by the owner); add the manifest from finding 1; propose the schema to `packages/contracts` through its owner.
