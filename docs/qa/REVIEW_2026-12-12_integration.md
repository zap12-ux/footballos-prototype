# Independent review: 2026-12-12 integration merge

Scope: `git diff d879d99..HEAD` (44 files, +732/-84) on `integration` at bb8a26d. Read-only review; no code changed.
Baseline run on the same commit: `npm install`, `npm run typecheck`, `npm test`.

## Findings (ranked)

### 1. Medium: the UI sweep seed breaks when the repo path contains a space
- **File:** `tests/e2e/sweep-seed.mjs:12`
- **Scenario:** The repo lives under a path with spaces (the owner's checkout does: `Developing AI Solutions`). `new URL(import.meta.url).pathname` keeps the `%20` escapes, so `root` becomes `.../Developing%20AI%20Solutions/...` and `fs.readFileSync(root/fixtures/media/clips/play-1.mp4)` throws ENOENT before the browser starts. `npm run e2e:ui` fails on that machine. I reproduced the encoding with a standalone `.mjs` file in a spaced directory; I did not run the e2e script itself (it needs Chrome and playwright-core).
- **Fix:** `const here = path.dirname(fileURLToPath(import.meta.url));`, as `tests/e2e/ui-viewport-sweep.mjs:21` already does. `tests/e2e/b6-lib.mjs:20` has the same pattern and predates this range.

### 2. Medium: the full `npm test` run is not green on this commit
- **Files:** `apps/web/src/tests/film/assetPage.test.tsx`, `apps/web/src/tests/iteration1/evidenceLinks.test.tsx`, `apps/web/src/tests/iteration1/unsavedWork.test.tsx`
- **Scenario:** The full run gave 5 failed / 221 passed in the web workspace, all `Test timed out in 30000ms/60000ms`, with `HTMLCanvasElement.getContext` not implemented in jsdom. The same three files pass 15/15 when run alone (`npx vitest run <the three files>` in `apps/web`). So this looks like load-dependent timeouts, not a logic regression, but the single full run is not a clean baseline. Other workspaces: api 128/128, contracts 85/85, ai 120/120, media 41/41 and one more package 8/8, all passing.
- **Fix:** Raise `testTimeout` for these files or mock `getContext` in `src/tests/setup.ts`, then re-run `npm test` twice to confirm it is stable.

### 3. Low (pre-existing): share-link responses expose `tokenHash`
- **Files:** `apps/api/src/services/share.ts:12-13` (serializer), `packages/contracts/src/plans.ts:135` (schema), read by `apps/api/src/routes/plans.ts:130-134` and `:143-147`.
- **Scenario:** Any team member calling `GET /plan-versions/:id/share-links` gets `tokenHash` for every link on that version. A SHA-256 of a 256-bit random token does not grant access, because `resolveShareToken` hashes the presented token, so the risk is low. It is still unneeded exposure of a credential-derived value.
- **Fix:** Remove `tokenHash` from the `ShareLink` schema and the serializer; keep it server-side.

### 4. Low (pre-existing): the per-version share-link list is open to any team member
- **File:** `apps/api/src/routes/plans.ts:130-134`
- **Scenario:** Create is limited to head coach or unit coordinator (`plans.ts:125`, which is the change in this merge), and `CONTRACTS.md` now says so. The list route only calls `requireMembership`, so a position coach or analyst can see every link's metadata (creator, expiry, revocation) for plans of any unit. The team-level list at `plans.ts:143-147` requires head coach.
- **Fix:** Apply `policy.canApproveUnitPlan(m, planOf(v).unit).allowed` to the list route, or document that metadata is visible to members.

### 5. Nit: a negative `?t=` value is shown as a cited time
- **File:** `apps/web/src/pages/AssetPage.tsx:66`
- **Scenario:** `Number('-5')` is finite, so a deleted-film page shows "the cited snap at" a negative time.
- **Fix:** Require `Number(requestedParam) >= 0` in the condition.

### 6. Nit: `stablePageId` silently accepts non-hex ids
- **File:** `apps/api/src/services/playbook.ts:79-80`
- **Scenario:** `Buffer.from(x, 'hex')` stops at the first non-hex pair without error. Document ids come from `crypto.randomUUID()`, so this is unreachable today; a future id format could collide silently.
- **Fix:** Validate `documentId` with `IdSchema` (or a UUID regex) before deriving.

### 7. Doc (unverified claim): UI sweep record
- **File:** `docs/qa/UI_SWEEP.md` (record dated 2026-12-05: "Pages 40/40 ... axe violations 0")
- **Scenario:** Not reproduced in this review (no Chrome run). Treat the record as the author's claim until someone re-runs `npm run e2e:ui` on a current build.

## Checked and clean

- **Authorization:** No new route registrations in `apps/api` in this range; the only route change is in `plans.ts:125`, which now restricts share creation to head coach or the unit's coordinator (tested at `coaching-plans.test.ts`, 403 for position coach, other-unit coordinator and analyst). Revocation (`plans.ts:135-141`) allows creator or head coach. Web changes (`ScoutingPage.tsx`, `AssetPage.tsx`) only read data through existing endpoints.
- **Input validation:** Share creation still goes through `CreateShareLinkRequestSchema`. Re-extract takes no body. Schedule-file changes only add columns and skip rows that have no opponent and no date (with a warning); unknown game types still produce row errors (`schedule-import.ts:89`).
- **Secrets and personal data:** Scanned added lines for emails, absolute paths (`/Users`, `/private`, `/tmp`) and real-name patterns. Only doc-level matches: `DEMO_FOOTAGE_SOURCES.md` and `QA_REPORT_A6.md` had absolute paths replaced in this range; fixture and seed emails use `example.test`; teams and opponents are fictional.
- **Forbidden providers:** No Claude, OpenAI or demo/mock code in product paths. Mentions of Claude are in `AI_USE_DISCLOSURE.md` and D-025 and describe the development process, which matches the disclosure.
- **Contract drift:** `CONTRACTS.md` share-creation row matches `plans.ts:125`. The new PDF `Type` column maps to the existing `kind` header alias (`schedule-import.ts:11`), and `scrimmage`/`jamboree`/`preseason` map to the existing `scrimmage` kind (`schedule-import.ts:43`). The stable page id is a version-5 UUID; I did not separately check it against `IdSchema` (`packages/contracts/src/common.ts:6`), but the cooldown suite passes stable ids through the API.
- **Decisions:** D-022 to D-025 match the code (cooldown setting, `ocr: 'off'` replacing the OCR change, vitest 4.1.12 in every package, the CI `qc` job in `.github/workflows/ci.yml`). No prior decision reversed; the one removed line (scanned-PDF OCR note) is replaced by the new refusal wording.
- **Build:** `npm run typecheck` exit 0 on this commit.

## Not checked

- `npm run e2e:ui` (needs Chrome and playwright-core), `npm run build`, live Ollama behaviour (not configured in this review).
