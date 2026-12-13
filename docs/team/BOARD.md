# FootballOS v2 board

Lead is the only writer. States: ready · building · review · QA · merged · blocked.
The older `TASK_BOARD.md` is the October build history; this board covers v2 only.
Method: deliverables/footballos_v2_backlog (multi-agent method). WIP limit: 3 authors + 1 reviewer.

Integration branch: `integration`. v2 work branch so far: `feat/v2-design` (slices 0-2, local only, not pushed).

| Story | Title | Agent | Branch | State | Blockers |
|---|---|---|---|---|---|
| slice 0 | Design foundations, under-construction pages | lead | feat/v2-design | built, committed `5e28adb` | not merged |
| slice 1 | State screens, contrast, logo lockup | lead | feat/v2-design | built, committed `df8d545` | not merged |
| slice 2 | Keyboard review queue (A/R/C/S) | lead + reviewer | feat/v2-design | built, committed `7ffe30c`; full suite 239/239; reviewer defects fixed | owner demo; coach test of time-to-confirm |
| R0-spike | Local engine + folder-sync spike (ADR-0) | not started | story/r0-sync-spike | ready | brief: briefs/V2-R0-sync-spike.md |

Owner decisions pending: ADR-0 option (A local engine + folder sync, B, C); push/PR/merge of feat/v2-design; data migration; mobile folder access.
Rule reminders: no push, merge or deploy without the owner; fixtures only; no unmeasured numbers.
