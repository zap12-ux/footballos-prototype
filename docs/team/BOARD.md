# FootballOS v2 board

Lead is the only writer. States: ready · building · review · QA · merged · blocked.
The older `TASK_BOARD.md` is the October build history; this board covers v2 only.
Method: deliverables/footballos_v2_backlog (multi-agent method). WIP limit: 3 authors + 1 reviewer.

Integration branch: `integration`. v2 work branch so far: `feat/v2-design` (slices 0-2, local only, not pushed).

## Scope of the build

The build establishes each capability end to end on fixtures and seeded data. Coach testing is a separate phase after the v2 design is implemented, so no screen claims a measured benefit. Each capability page says "built, not yet tested with coaches". A capability leaves its under-construction page only when it works end to end.

## Phasing (estimates, not measurements; one calendar range per phase)

| Phase | Estimate | Depends on |
|---|---|---|
| Slices 0-2 | done | none |
| R0 sync spike + ADR-0 | 2-4 days to a result | owner's option choice |
| Slice 3 tendencies and plan polish | 2-4 days, overlaps the spike | none |
| R2 sync, annotation, collaboration | 2-4 weeks if option A holds | spike result, frozen event schema |
| R3 devices, public site, accessibility audit | 1-2 weeks, parallel per page | R2 screens exist |
| Merge feat/v2-design to integration | on owner approval | owner |
| Coach test (after the build, not in this timeline) | later | build finished |

Build finish line: about 4-7 weeks of calendar time, mostly R2. If the spike fails convergence or conflict tests, option A is out and R2 is redesigned (more time).

## Stories

| Story | Title | Agent | Branch | State | Blockers |
|---|---|---|---|---|---|
| slice 0 | Design foundations, under-construction pages | lead | feat/v2-design | built, committed `5e28adb` | not merged |
| slice 1 | State screens, contrast, logo lockup | lead | feat/v2-design | built, committed `df8d545` | not merged |
| slice 2 | Keyboard review queue (A/R/C/S) | lead + reviewer | feat/v2-design | built, committed `7ffe30c`; full suite 239/239; reviewer defects fixed | owner demo |
| R0-spike | Local engine + folder-sync spike (ADR-0) | session r0-sync-spike | story/r0-sync-spike | built, committed `4ae5c43` (not merged); recommends option A for labels/comments/annotations, server kept for AI jobs and media; 10,001 events rebuild in a median of 443 ms (Node 25, i5 laptop) | no real sync client tested; waiting on owner for the iCloud test setup (brief: briefs/V2-R0-sync-spike.md) |
| slice 3a | Review queue undo (6 s hold), timing summary copy, coach-test protocol (docs/qa/V2_REVIEW_QUEUE_COACH_TEST.md) | lead + reviewer | feat/v2-slice3 (worktree in session scratchpad) | built, committed `13dabf4`; full suite 241/241; reviewer defects fixed | not merged; not checked in a browser; naming: slice 3 below is a different, unstarted item |
| slice 3 | Tendencies and plan polish | not started | story/s3-tendencies | ready | brief not written |
| T-01 | Timing instrumentation: local per-decision timing plus a manual-tagging baseline, so the later coach test has data from session one | partly done in 3a | story/t01-timing | per-decision timing and copy-summary built; manual-tagging baseline not built | brief not written; local only, no third-party analytics |
| R2 | Sync, annotation, collaboration | not started | n/a | blocked | ADR-0 decision, frozen event schema |
| R3 | Devices, public site, accessibility audit | not started | n/a | blocked | R2 screens |

Owner decisions pending: how to run the sync-client test (iCloud plus a second device, or skip); ADR-0 option (A local engine + folder sync, B, C); push/PR/merge of feat/v2-design; data migration; mobile folder access.
Rule reminders: no push, merge or deploy without the owner; fixtures only; no unmeasured numbers.
