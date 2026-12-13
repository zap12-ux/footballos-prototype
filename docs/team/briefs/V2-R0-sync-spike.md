# Story brief: V2-R0 Local engine + folder-sync spike

Release/slice: R0. Goal (one sentence): learn in two weeks whether a local engine with an append-only per-author event log in a shared folder can back v2's collaboration claims.
Files you may change: a new `spikes/sync/**` package and `docs/adr/0001-*.md`. Files you must not touch: apps/web, apps/api, packages/contracts (propose schema changes in the ADR).
Contracts needed: draft event schema (label decision, comment, annotation) as a proposal only.
Acceptance criteria:
- Two simulated authors write events to one folder; a rebuilt SQLite index converges to the same state regardless of file arrival order.
- Conflict case (same label decided twice) is detected and surfaced, never silently overwritten.
- Measured, not assumed: index rebuild time for 10k events, and behaviour when a sync client delivers files late or duplicated.
- ADR states the recommendation (A/B/C) with the measured evidence and what would change it.
Verification: spike tests pass; results table in the ADR.
Rules in force: fixtures only, no real Hudl data, no unmeasured numbers, no v2 claim ("no accounts", "uploads nothing") carried into the product without this evidence.
Out of scope: UI, auth, mobile, migration of prototype data.
Stop and report if: the approach fails twice, or it needs a package install or a file outside the list.
Budget: set a token ceiling before starting; stop and report if exceeded.
