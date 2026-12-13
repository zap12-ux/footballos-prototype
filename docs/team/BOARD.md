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
| Slice 4b tendencies filters, 4c plan polish | both done (4c is a small CSS pass; larger plan work is backlog H-01) | none |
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
| R0-spike | Local engine + folder-sync spike (ADR-0) | session r0-sync-spike | story/r0-sync-spike | built, committed `4ae5c43` (not merged); recommends option A for labels/comments/annotations, server kept for AI jobs and media; 10,001 events rebuild in a median of 443 ms (Node 25, i5 laptop) | no real sync client tested: owner skipped the iCloud test, the session removed its test folder and processes and recorded this as an open risk in the ADR (brief: briefs/V2-R0-sync-spike.md) |
| slice 3a | Review queue undo (6 s hold), timing summary copy, coach-test protocol (docs/qa/V2_REVIEW_QUEUE_COACH_TEST.md) | lead + reviewer | feat/v2-slice3 (worktree in session scratchpad) | built, committed `13dabf4`; full suite 241/241; reviewer defects fixed | not merged; browser-checked on fake and real API; real API exposed the queue closing after a save, fixed in `feat/v2-slice4` with a regression test; naming: slice 3 below is a different, unstarted item |
| slice 4b | Tendencies: down-and-distance filters (1st and 10, 2nd and long, 3rd and short), not-enough-plays state; contract change `situation` query param | lead + reviewer | feat/v2-slice4 (worktree in session scratchpad) | built, committed `ecc103e`; typecheck and build clean; AI 135, API and page tests pass; reviewer defects (stale hash, unfiltered hash, film list, distance 0) fixed | not merged; browser-checked on the fake API and on the real API with seeded data (filter counts match the seed); one known flaky web test (unsavedWork PC-03) passes alone; snapshots still cover all plays |
| slice 4c | Plan polish: Plans already used v2 shell styling, so only item rows changed (dividers, inline Remove); CSS only | lead | feat/v2-slice4 | built, committed `81d07dc`; plan flow tests 12/12, typecheck clean | not merged; browser-checked on the fake API at narrow width only; light theme and tablet not checked; disabled "Draft saved" button renders red (shared button state, left) |
| T-01 | Timing instrumentation: local per-decision timing plus a manual-tagging baseline, so the later coach test has data from session one | done in 3a + 4a | feat/v2-slice4 | per-decision timing and copy-summary (3a); manual-tagging baseline stopwatch `46471bd` (4a), stored in the browser only; browser-checked | not merged; no real timing exists yet; coach test still to run |
| R2.1 | Play comments on the server: threads, one reply level, resolve/reopen; contract `playComments`, table `play_comments`, migration 0006, 4 routes, Comments section on the film page | lead + builder + reviewer | feat/v2-r2-comments (cut from feat/v2-slice4) | built, committed `dc0de6a`; typecheck clean; API 134/134; web 247/248 (the one failure is a load-timeout flake in reviewQueue, passes alone 7/7); reviewer defects fixed (segments with comments survive reprocessing, sign-out warning, Reply labels, foreign-parent test) | not pushed, not merged; browser-checked on the fake API only (post, resolve, count); not run on the real API; lint not run; migration hand-written without a snapshot; failed list refresh after a post shows no error; no edit or delete of comments yet |
| R2 next | Annotations, playlists | not started | n/a | scope needed | owner go-ahead for contract change |
| R3 | Devices, public site, accessibility audit | not started | n/a | blocked | R2 screens |

Branch chain, all pushed to GitHub, none merged: feat/v2-design (slices 0-2, board) -> feat/v2-slice3 (3a) -> feat/v2-slice4 (4a, 4b, 4c; head `81d07dc`) -> feat/v2-r2-comments (R2.1, local only). The board file lives on story/r0-sync-spike.

Owner decision (ADR-0, recorded): keep accounts with MFA, so option A (no accounts, folder sync) is out as the primary design; the server and accounts stay (option B, or C with folder sync only as an optional extra). Consequences: R2 collaboration is built on the existing server; v2 copy that says "no accounts" or "uploads nothing" must be corrected; the R0 spike stays as research only; R2 is no longer blocked on a sync-client test.

Owner decisions pending: B vs C detail; whether a real sync-client test is ever run (skipped for now); push/PR/merge of feat/v2-design; data migration; mobile folder access.
Rule reminders: no push, merge or deploy without the owner; fixtures only; no unmeasured numbers.
