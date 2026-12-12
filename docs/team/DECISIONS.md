# FootballOS architecture and delivery decisions

Append-only log. Newest at the bottom. Each entry: date, decision, why, consequences.

## D-001 · 2026-10-25 · Execution mode for the development team
**Decision.** Lead-coordinated parallel subagents (Claude Code `Agent` tool), each in its
own git worktree and branch of this repository, at most four active at once. Follow-ups go
to the same named agent so it keeps its context.
**Why.** The harness in this session exposes background subagents and cross-agent messaging
but no agent-team tool, although `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1` is set in user
settings. Role headings in one transcript would not be delegation.
**Consequences.** Every brief must be self-contained. Integration, merge order and
verification stay with the lead. Mode is re-checked at the start of each session.

## D-002 · 2026-10-25 · Monorepo with npm workspaces; prototype preserved as `apps/web`
**Decision.** `apps/web` (existing React 19 / Vite 6 / Vitest prototype, moved intact with
history), `apps/api`, `packages/contracts`, `packages/media`, `packages/ai`. npm (not pnpm)
because the repo, lockfile and the Pages workflow already use npm.
**Why.** The Module 7 prototype is graded coursework with 58 regression tests that the
brief requires us to keep; the new product grows around it rather than replacing it.
**Consequences.** `main` keeps serving the graded prototype at
https://zap12-ux.github.io/footballos-prototype/ until the owner decides otherwise. All new
work lands on `integration`. The Pages workflow now builds from `apps/web`.

## D-003 · 2026-10-25 · Single-host stack: Node 22+, Hono, SQLite, local disk, bundled ffmpeg
**Decision.** API: Hono on `@hono/node-server` with zod validation and `hono/client` for
typed clients. Database: SQLite via `better-sqlite3` + Drizzle ORM with SQL migration files
in `apps/api/drizzle`. Storage: private directory under `FOOTBALLOS_DATA_DIR`. Media tooling:
`ffmpeg-static` / `ffprobe-static` (probe on this Mac: ffmpeg 6.1.1 runs, better-sqlite3
builds, `node:sqlite` also available). Background jobs: SQLite-backed job table with
leases, heartbeats, bounded retries, cancellation and restart recovery, run by an
in-process worker loop (separately startable).
**Why.** One coaching staff, private use, controlled cost. No Docker or Postgres is
installed locally; SQLite + local disk is reproducible, backup-able (file copy + WAL
checkpoint) and runs on a Mac mini or a small VPS. Hono's typed client gives generated
client types without a codegen step.
**Consequences.** Horizontal scaling is out of scope. Per-worker isolation = separate
`FOOTBALLOS_DATA_DIR` and ports (see WORKFLOW.md). Migration sequencing is owned by B.

## D-004 · 2026-10-25 · Primary model adapter: Anthropic Claude vision over sampled frames
**Decision.** One `VisionLabeler` adapter interface in `packages/ai`; first implementation
targets the Anthropic Messages API with ordered, timestamped frame sequences per segment;
an OpenAI adapter is the second candidate; open-source (Qwen3-VL) is evaluated only on
paper until footage and hosting exist. Provider selection per team is configuration.
**Why.** The brief allows OpenAI, Anthropic and open source and asks for one primary
behind a replaceable adapter. Native video input across providers is uneven; frame
sampling with recorded timestamps is provider-neutral and makes "what the model saw"
auditable.
**Consequences.** No API key is configured in this environment and no paid call is made
without the owner's authorization (§14 of the brief). Without a key the system reports
`provider_unavailable` truthfully and manual labeling remains available. Measured model
comparison is **blocked on footage, keys and budget** (see TASK_BOARD.md).

## D-005 · 2026-10-25 · Footage policy
**Decision.** Development fixtures: the six SWOSU end-zone clips already in
`apps/web/public/demo-film` (CC BY-NC 4.0, credited). Full-game processing and the landing
montage require owner-provided or verified-licensed footage; until then the montage ships
with the credited clips behind a documented fallback and the requirement stays **open**.
**Why.** No full-game fixed-sideline footage, roster or playbook exists in the repository.
**Consequences.** Segmentation and quality assessment are developed on short clips and
must be re-verified on a real full game before Milestone E.

## D-006 · 2026-10-25 · Ownership of shared surfaces
| Surface | Owner |
| --- | --- |
| Database schema, migration order | B (Backend) |
| `packages/contracts` (schemas, API types) | B, spec by lead |
| Root `package.json`, `package-lock.json` | Lead (workers edit only their own workspace manifest; lead regenerates the lockfile at integration) |
| Global routing (`apps/web/src/app/router.tsx`) | A (Frontend) |
| Design tokens (`apps/web/src/styles/tokens.css`) | A (Frontend) |
| Deployment configuration (`.github/workflows`, `deploy/`) | F (Deployment); lead until F is active |

## D-007 · 2026-10-25 · Agent Build Console: integration approach
**Decision.** Owner-only localhost console at `tools/agent-console` (Hono + SQLite + SSE)
and `tools/agent-console-ui` (React 19 + `@xyflow/react`). Agents talk to it through the
`agentctl` CLI from their Bash tool (operations `report_status`, `ask_user`,
`get_user_response`, `acknowledge_response`, `report_task_result`). Owner answers reach an
agent primarily by the agent's own long-poll and acknowledgment; if the agent's turn has
already ended, the lead resumes it with Claude Code `SendMessage` and records a
`message.delivered` runtime event. Lifecycle (`agent.spawned/completed/failed`) is posted
by the lead from real Agent-tool results and task notifications. An MCP stdio server and a
hook forwarder are shipped for future sessions and marked untested in a live session.
**Why.** Claude Code here exposes no dashboard API, hooks are snapshotted at session start,
and MCP servers registered now would only load in a new session. The CLI path is supported
today and every step leaves verifiable evidence (token-bound fetch, ack, subsequent event).
**Consequences.** The console is built and proven with two real agents before the product
workers launch (brief §1). Contract: `tools/agent-console/CONTRACT.md`.

## D-008 · 2026-10-25 · A second Claude Code session joins as Deployment / Reliability (F)
**Decision.** Session `footballos-11`, started by the owner, takes A7 under the lead's
direction in `.worktrees/f-deploy` (`wt/f-deploy`), paths `.github/**`, `deploy/**`,
`scripts/**`. It is the third of at most four concurrent specialists and will be registered
as a console node when the console is live.

## D-009 · 2026-10-25 · Hosting target (provisional, owner confirmation pending)
**Decision (provisional).** Deployment documentation targets one small cloud VM with a
persistent volume (Node 22, SQLite and `FOOTBALLOS_DATA_DIR` on the volume, off-host backups
to object storage), with the single local Mac as the documented fallback. Provider is not
chosen; F documents two or three options with dated official pricing. Nothing is provisioned
or paid for without the owner's explicit authorization in the lead's session.
**Why.** The owner indicated a simple cloud hosting location (relayed from session
footballos-11; to be confirmed directly with the lead).

**Update 2026-10-25 (D-009).** Provider chosen: DigitalOcean (Basic Droplet 2 vCPU / 4 GiB,
Block Storage volume, Spaces for off-host backups; about $39/month at the reference size per
`deploy/README.md`). Relayed from the owner by session footballos-11. This chooses the
provider only; creating an account, provisioning, payment, deployment and moving any film
each need separate explicit approval from the owner in the lead's session.

## D-010 · 2026-10-25 · Exactly one lead session; forks must not resume agents
**Decision.** Only the original lead session resumes, messages or stops specialist agents.
A fork of the lead session must not send messages to the agents, post to the console as
lead, or edit worktrees; it may read the board and the console only.
**Why.** At 12:52 a fork of the lead (opened because the owner believed the lead had
stopped) resumed all four product agents by message, which created second copies writing
into the same worktrees; the Media copy committed 7e6bcde and the AI copy overwrote
`packages/ai/src`. The copies were stopped at 12:58. Agents now commit WIP after every
module so any overwrite is recoverable with git.
**Consequences.** The console shows the lead's own status; a long silence from the lead means
it is waiting on agent notifications, not stopped. Four `agent.resumed` events posted by the
fork at ~12:53 are annotated as disregarded.

## D-011 · 2026-10-25 · Landing montage uses AI-generated football action, not evaluation footage
**Decision.** The public landing hero montage will be built from AI-generated clips of
football players tackling and making plays. The credited SWOSU clips stay inside the
prototype demo flow only. Until generated clips exist the hero shows a designed poster
with no video, driven by `apps/web/public/montage/manifest.json`.
**Why.** Owner instruction (2026-10-25). Keeps evaluation footage out of marketing use and
removes the CC BY-NC question for the public site.
**Consequences.** The montage requirement stays **open** until the generated asset exists,
its generation terms permit this use, and playback is verified (brief §4). Generation route
and any cost need the owner's authorization (D-004 rule on paid provisioning applies).

## D-012 · 2026-10-25 · Repository moved off the iCloud-synced Desktop
**Decision.** The outer course repo, the nested `footballos-prototype` repo and `.worktrees/`
now live at `~/Projects/FootballOS` (owner-approved). Worktree pointers repaired with
`git worktree repair`; launch configs and briefs re-pointed.
**Why.** iCloud Drive evicted tracked files repeatedly (about 10 GB free disk), which made the
typechecker, Vite and ffprobe read empty files and blanked the web app mid-verification.
**Consequences.** Historical documents (QA report, change summary) keep the old absolute paths
as written at the time. Recovery trick kept in WORKFLOW knowledge: for an evicted tracked
file, `rm` it and `git checkout -- <file>`.

## D-013 · 2026-10-25 · Share-link lifetime cap is 72 hours
**Decision.** Plan share links expire at most 72 hours after creation (owner answer to the
Backend question in Milestone C; the contract's 168 h was lowered). Shorter requests are
allowed; longer ones are rejected with 400.

## D-014 · 2026-11-21 · Plan approval history is immutable; overrides need a reason; one draft per unit
**Decision.** `GamePlanVersion` gains `overrideReason: string | null` (required, non-empty,
when `override` is true), `supersededAt` and `supersededByVersionId`. Approving a later
version marks the previous approved one `superseded` and fills those two fields; its
`approvedBy`, `approvedAt`, `override` and `overrideReason` are never cleared. A head-coach
approval is always an override (the role, not the unit list, decides) and
`POST /plan-versions/:id/approve` rejects it with `400` unless `overrideReason` is given; the
`plan.override_approved` audit event carries the reason. A plan keeps at most one `draft`:
the API already answered `409 draft_exists`; the mock now does too, and the web app opens the
existing draft and says so instead of creating another. Contract and `packages/contracts`
amended together (iteration 1, commit for HC-03 / HC-07).
**Why.** Round-1 findings HC-03 (superseding hid the original approver and time and captured
no reason) and HC-07 (two editable drafts for one unit). The contract already said "at most
one draft per plan"; the product disagreed with it in mock mode. The brief leaves the
override-reason shape open: a required free-text reason was chosen over an optional note
because the athletic-director scenario in HC-03 needs the "why" a week later, and a
required field is the only way to guarantee it is there. Coach input is kept: the reason is
stored with the version and in the audit row, never only in a transient note.
**Consequences.** `apps/api` migration `0004_plan_approval_history` adds the three columns
(nullable, so existing rows stay valid; existing override rows have no reason and are shown
as such). `apps/web` mock seed carries the fields. Round 2 retraces HC-03 by selecting a
superseded version and reading its approver, time, override flag and reason; HC-07 by
starting a new draft while one exists and landing on the existing draft.

## D-015 · 2026-11-27 · Demo modes removed; Ollama is the one model provider; the app joins hubandspokerecruiting.com
**Decision.** The web app runs only against `apps/api` (`VITE_API_MODE` and the in-browser mock
API are gone; the mock survives solely as a test fixture under `apps/web/src/tests/fakeApi`).
The Module 7 usability prototype (`/prototype/`, simulated AI, demo/research sessions) and the
`seed:demo` script are retired from `integration`; `main` keeps the graded prototype. The model
adapter is a single `OllamaVisionLabeler` / `OllamaPageLabeler` over a local Ollama server
(`OLLAMA_HOST`, default `http://127.0.0.1:11434`) running an open-source vision model
(`FOOTBALLOS_AI_MODEL`, default `qwen3-vl:4b`; `qwen3-vl:8b` on a 16 GiB+ server). The Anthropic
and OpenAI adapters, API-key configuration, the USD price table and `MONTHLY_COST_CAP_USD` are
removed; `ModelProvenance.provider` is `'ollama'` and `costUsd` is recorded as 0. The six credited
clips moved from `apps/web/public/demo-film` to `fixtures/media/clips` (tests only; nothing is
served). The app is planned as an addition to <https://hubandspokerecruiting.com/>, so the web
build takes `VITE_BASE_PATH` for a path prefix and `VITE_API_BASE_URL` for a separate API origin.
**Why.** Owner instruction (2026-11-27): remove the demo testing and make the app fully
functional around an open-source model from Ollama. Local inference keeps film on the team's
own machine, needs no provider account and has no per-call cost, which made the spend controls
of D-004 dead weight. Supersedes D-004's provider choice; the replaceable-adapter rule and the
"never a canned label" rule stand.
**Consequences.** Inference needs Ollama running with a vision-capable model pulled; the worker
checks reachability and the model's `vision` capability before extracting a frame and fails the
job non-retryably with `provider_unavailable` naming the fix (`ollama serve`, `ollama pull …`).
A static GitHub Pages deploy of the web app no longer makes sense (sign-in needs the API);
`deploy.yml` on `main` is untouched for the prototype. Model quality on real film is
unmeasured (EVALUATION_PLAN still applies); the 8 GiB development Mac runs the 4b model on CPU.

## D-016 · 2026-11-28 · Module 13 demo model and host; playbook upload by unit
**Decision.** The code default model stays `qwen3-vl:4b` (D-015). For the Module 13 demo the owner runs
`qwen3-vl:8b` by setting `FOOTBALLOS_AI_MODEL`. Ollama runs on a rented single-GPU server and listens on that
server's loopback only. The API and web app run on the developer's laptop, which reaches Ollama through an SSH
tunnel on a non-default local port (the laptop's own Ollama keeps its default port, so `OLLAMA_HOST` must name the
tunnel port in the untracked `apps/api/.env`). The laptop never runs inference. The Playbook page accepts document
uploads filed under a unit; the unit selector follows the active unit tab (patch V3, tested, not yet on
`integration`).
**Why.** The 4B model fits an 8 GiB laptop but the owner wants the larger model for the demo, and the laptop has
no GPU. Playbook upload was missing from the scope A flow.
**Consequences.** Frames sent for inference leave the laptop for the rented server, so only the credited clips in
`fixtures/media/clips` are intended to go there, and real game footage stays off it until the owner confirms the
footage approval (backlog item 3). The server's model store is on its local disk and is lost on a reset, so the
model must be pulled again. Server identifiers and the tunnel command are deliberately not recorded in this
repository. This entry records the owner's set-up as described to the assistant; the live run through the app has
not been done yet.

## D-019 · 2026-11-29 · Demo model tag is qwen3-vl:8b-instruct (supersedes the tag in D-016); first live run recorded
**Decision.** For the demo, `FOOTBALLOS_AI_MODEL` is `qwen3-vl:8b-instruct`, not `qwen3-vl:8b`. The code default and
the rest of D-016 (tunnel, loopback-only Ollama, laptop never runs inference) are unchanged.
**Why.** The first two live runs on the Mac, with `qwen3-vl:8b` (Ollama 0.40.19 on a rented A40), ended with
`truncated_output: response hit num_predict` at both 4096 and 16384 tokens, so no labels were produced. A direct test
on the server showed why: with `think: false` the `qwen3-vl:8b` build still wrote about 1,000 characters of hidden
reasoning before a one-word answer, so it ignores the setting the app sends. The `8b-instruct` build wrote no
reasoning for the same test.
**Evidence (live, 2026-11-29).** One clip, `play-1.mp4` (credited fixture, 6 s, one proposed play), through the web app
and API on the Mac and a tunnel to the server: 12 label proposals, 4,112 input and 1,145 output tokens, 23.3 s, cost
$0. A second run later the same day, on the code with `mac-delta-final.patch` applied, took 20.7 s and returned the
same 12 values (12 labels, 0 skipped segments). The `qwen3-vl:8b` runs took 2 min 20 s and 3 min 45 s and produced nothing. **Not established:** accuracy (no coach
labels were compared; the values were not reviewed, and some, such as I-form with 11 personnel and down, distance and
field position from a 4 s clip, look doubtful), and behavior on more clips.
**Consequences.** The job is recorded as "Succeeded" and the page shows "no model output" when a segment is skipped
for truncation; the reason is in the job record only. That should be surfaced to the coach (backlog). The server has no
persistent volume in this setup, so stopping it loses Ollama and both models; setting it up again is about 10 minutes.

## D-017 · 2026-11-29 · MFA enrollment offers a QR code, drawn in the browser by an in-repo encoder
**Decision.** The first-sign-in MFA page (`/enroll-mfa`, `EnrollMfaPage.tsx`) gains a "Show QR code" toggle next to
the typed setup key, the "Copy key" button and the `otpauth://` link, which all stay. The code is drawn from the
`otpauthUrl` that `POST /auth/mfa/setup` already returns, by a small encoder in
`apps/web/src/components/qr/` (QR byte mode, error-correction level M, versions 1 to 10, so up to 213 bytes). It
adds no dependency and no API or contract change. If a URL is ever too long, the toggle is not shown and the typed
key remains.
**Why.** Typing a 32-character base32 key by hand is error-prone: authenticator apps reject a key that contains
0, 1, 8, 9 or a mistyped letter. When the owner set up the first head coach on 2026-11-29, Google Authenticator
reported an invalid key for the typed key (the cause was not established; the API's key was checked and is valid
base32, so a transcription slip is the likely one). Scanning avoids transcription. An in-repo encoder was chosen over a package so that `package.json` and
the lockfile stay untouched while the patch stack is in flight, and so that the secret is never sent to a
third-party image service or script.
**Consequences.** The QR is always black on white, even in dark theme, because scanners need that contrast. Anyone
who can see the screen can add the key, and the page says so. The encoder is a new piece of security-adjacent code
that the project now owns; it is covered by unit tests (a recorded matrix, size and structure checks, the 213/214
byte limit, the toggle) and was checked once against an independent decoder (macOS CoreImage) on versions 1, 2, 8
and 10, UTF-8 text and a full 213-byte payload. On 2026-11-29 the owner scanned the code on the running app with
Google Authenticator and the Confirm step succeeded (reported by the owner; no recording or screenshot is kept).
Other authenticator apps and a recorded walk of the page have not been done.

## D-018 · 2026-11-29 · Schedule import reads Excel, PDF and CSV files, with no new dependency
**Decision.** The Schedule page's import card accepts an `.xlsx`, `.pdf` or `.csv` file (up to 5 MB) as well as
pasted CSV. The web app posts the raw file to a new route, `POST /teams/:teamId/schedule-imports/file?seasonId=&filename=`;
the API converts it to the CSV text the importer already validates, and the coach sees the same preview (rows,
per-row errors, apply or discard) plus plain-language notes on how the file was read. Contract first:
`ScheduleFileImportQuery`, `ScheduleFileImportResponse` and `SCHEDULE_FILE_MAX_BYTES` in
`packages/contracts/src/team.ts`. No database change. The web client is `apps/web/src/api/scheduleFile.ts`, which
(like `setup.ts`) calls the route directly and does not touch the protected `api.ts` or `http.ts`.
*Excel:* an in-repo reader (`apps/api/src/services/xlsx.ts`, Node's zlib) takes the first visible sheet with data,
finds the header row within the first 40 rows (it needs an Opponent column), and turns date, time and date-time
cells and text such as "Fri, Sep 11" into `YYYY-MM-DD` and `HH:MM`; a missing year is taken from the season.
Limits: 500 zip parts, 20 MB per inflated part, 2000 rows by 60 columns. `.xls` is refused with Save-As steps.
*PDF:* the existing `extractDocument` (text layer, OCR for pages without one) then a line parser
(`services/schedule-file.ts`): a line needs a date and an opponent; week, time and home/away are picked up when
present; at most 12 pages and 90 seconds.
**Why.** Typing a season in by hand is slow, and schedules arrive as spreadsheets or PDFs. Reusing the CSV importer
keeps one validation path ("preview first, nothing is saved until apply") and needs no schema change. As in D-017,
an in-repo reader was chosen over a package so `package.json` and the lockfile stay untouched during the patch stack.
**Consequences.** PDF reading is heuristic because layouts vary: the response always carries a "check every row"
warning, and apply stays blocked while any row has an error. *Amended (backlog 24, 2026-12-05):* schedule import no longer
OCRs scanned PDFs. Tested on an image-only scan, OCR recovered 2 of 11 rows with garbled names, a silent partial success;
a PDF with no text layer is now refused with a message to export Excel or CSV. Playbook intake still uses OCR.
Excel formulas are not evaluated, merged cells are not expanded, and only one sheet is read. Old `.xls` and Apple
Numbers files are not supported. The uploaded file is not kept; only the converted rows are stored, as with CSV.
Evidence: tests that build a real `.xlsx` and a real PDF from invented team names, and call the route as different
roles. Not done: running real schedule files through it (none are in the repository, and the owner's own schedule
has not been tried), an OCR test on a scanned schedule, and a recorded walk of the page.

## D-020 · 2026-11-29 · Reasoning tags of Qwen3-VL are not supported; empty and reasoning-only replies are reported plainly
**Decision.** (The demo model choice itself is also recorded in D-019.) The default model is `qwen3-vl:4b-instruct` and the Module 13 demo model is `qwen3-vl:8b-instruct`. The
reasoning tags `qwen3-vl:4b` and `qwen3-vl:8b` are not used. This supersedes the tags named in D-015 and D-016.
Also: an empty model reply is reported as such (not as invalid JSON). A reply with reasoning text and no answer fails the
whole job at once (reason `model_reasoning_only`, not retried, not skipped per segment), because a retry or a larger
budget cannot fix it and skipping every segment would end the job as a success with no labels.
**Why.** A direct test on Ollama 0.40.19 (CPU, 2026-11-29) showed `qwen3-vl:4b`, which lists the `thinking`
capability, ignores `think: false`: 64 tokens all went to `message.thinking` and `content` stayed empty until
`num_predict` ran out. `qwen3-vl:4b-instruct` (no `thinking` capability) answered in 2 tokens. The 8B reasoning tag
is the same family and was expected (not measured) to fail the same way on the demo server. The measurement came from a
cloud session, so it is not reproducible from this repository alone. The 8B instruct tag exists on the
registry (6.19 GB). Not measured: label quality of either variant.
**Consequences.** The owner changes `FOOTBALLOS_AI_MODEL` in the untracked `.env`. The server pulls
`qwen3-vl:8b-instruct`. Earlier notes and the deck that say `qwen3-vl:8b` need the new tag. Only the 4B pair was
tested live in the cloud; the 8B instruct tag was run live on the Mac the same day (D-019).

## D-021 · 2026-11-29 · The session cookie is Secure by default in production
**Decision.** `COOKIE_SECURE`, when unset, is now true if `NODE_ENV` or `FOOTBALLOS_ENV` is `production` and false
otherwise. An explicit `COOKIE_SECURE=true|false` always wins. `.env.example` no longer sets it.
**Why.** It used to default to false even in production, so a production deployment that forgot the setting served
the session cookie without the Secure flag (found in the production-mode check of 2026-11-29). Owner decision.
**Consequences.** A production build served over plain http, for example on a laptop, will not keep its session
unless `COOKIE_SECURE=false` is set. Development is unchanged (false), because some browsers refuse Secure cookies
over plain http on localhost. An existing untracked `.env` that already says `COOKIE_SECURE=false` keeps that value.

## D-022 · 2026-12-05 · Playbook re-extraction has a per-document cooldown and stable page ids
**Decision.** `POST /playbook/documents/:id/re-extract` answers 429 (`rate_limited`, `details.retryAfterSec`) when the
same document was re-run less than `PLAYBOOK_REEXTRACT_COOLDOWN_SEC` seconds ago (default 60, 0 disables). The clock
is the last `playbook.extraction_rerun` audit event. Page ids are now a UUID v5 of the document id and page number, so
a re-run keeps every page id.
**Why.** Backlog 18: the only limit was one active job per document, and a re-run changed every page id, breaking
anything that cited one. Decided and edited proposals cite `{documentId, pageNumber}`, so they already kept their page.
**Consequences.** Rapid repeat clicks get a plain "wait before running it again" message. Existing pages keep their old
random ids until the document is next re-extracted, which is when they move to the derived ids.

## D-023 · 2026-12-05 · The QC scan runs in CI as an advisory job
**Decision.** `.github/workflows/ci.yml` has a `qc` job that builds the web bundle, then runs `npm run qc -- scan`
and `npm run qc -- gate --quiet`. The job has `continue-on-error: true`, so it never blocks a merge. `--quiet` is a
count-only gate mode. The ledger stays on the runner and is not uploaded.
**Why.** The repository is public, so CI logs must not list unfixed findings. Advisory first shows the gate's counts
before the team decides whether to enforce it.
**Consequences.** A failing gate shows as a warning, not a red build. Making it blocking means removing
`continue-on-error`, which would be a later decision.

## D-024 · 2026-12-05 · Vitest upgraded from 2.1 to 4.1.12
**Decision.** Every workspace that tests with vitest moved to 4.1.12.
**Why.** The QC dependency scan found two high-severity advisories in the 2.1 line (QC-0012, QC-0015), both
dev-only. The upgrade clears them.
**Consequences.** The lockfile shrank by about 1,200 lines. Local test config written for vitest 2 may need review.

## D-025 · 2026-12-05 · Coding agents run from a local kanban board, without permission prompts, in isolated worktrees
**Decision.** Backlog items can be worked in parallel by Claude Code agents launched from a local kanban board. Each
task gets its own isolated, temporary git worktree and a `vk/*` branch cut from `integration`. The agents started
with approvals required, but the approval prompts expired and the first commands were denied. The owner then switched
the board agents to run without permission prompts. The safeguards are the isolated worktrees, no push rights for the
agents, and owner review of every branch before anything merges. The existing rules still apply: Ollama only, no demo
modes, no real names or emails, anonymized fixtures only. This sits beside D-001 (lead plus subagents in `wt/*`
worktrees) and does not replace it.
**Why.** Independent items can proceed at once without sharing a working tree, and expiring prompts stalled the agents.
**Consequences.** Nothing a board agent does is gated by a prompt, so the owner's branch review is the only check
before merge. Branches may touch the same files, so the owner resolves any merge conflicts. The board is local and
is not part of the repository. `docs/AI_USE_DISCLOSURE.md` states this use.
