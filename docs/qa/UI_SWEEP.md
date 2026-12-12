# UI viewport sweep (backlog 13)

`npm run e2e:ui` (`tests/e2e/ui-viewport-sweep.mjs`) signs in through the real UI in Google Chrome and checks each
route at 1280x860, 1024x768, 768x1024 and 375x812 for horizontal overflow, axe-core violations (all impacts are
listed; serious/critical fail the run) and tap targets under 40px (<= 960px wide).

## Setup
- Install `playwright-core` once outside the repo: `mkdir -p ~/.fos-playwright && cd ~/.fos-playwright && echo '{"name":"fos-playwright","version":"1.0.0","private":true}' > package.json && npm i playwright-core`.
- Run: `FOS_PLAYWRIGHT_DIR=$HOME/.fos-playwright npm run e2e:ui`. Chrome comes from `FOS_CHROME`, else the macOS app bundle, else `/usr/bin/google-chrome`.
- Workspace packages must be built first (`npm run build -w packages/contracts -w packages/media -w packages/ai`).

## Seeded data
`tests/e2e/sweep-seed.mjs` fills the throwaway workspace through the API before the browser starts, so pages render
with content: a season, opponent and game; three extra staff (coordinator, position coach, analyst, `example.test`
addresses, random in-memory passwords); one film (`fixtures/media/clips/play-1.mp4`, processed by the real bundled
ffmpeg worker) with three plays and coach-entered labels taken from the anonymized `packages/ai/test/fixtures/hudl/coach.jsonl`;
one approved offense plan; one playbook document (`fixtures/documents/demo-playbook.pdf`).
No model is involved: Ollama is not configured, inference is never started, and labels are manual entries.
Playbook extraction is not run, so the playbook page shows the uploaded document without extracted concepts.

The film page (`/app/film/:assetId`) is part of the route list; the sweep fails a width if its label table
(`table.review-table`) is not visible with at least 3 play rows. Any small tap target now fails the run.

## Record: 2026-12-05 (macOS, Chrome app bundle, Node 25)
Pages 40/40 (10 routes x 4 widths, including the seeded film page), errors 0, horizontal overflow 0,
axe violations 0, small tap targets 0.

First seeded run found 8 small tap targets, all on the new content and all fixed in `apps/web/src/styles.css`
(no check relaxed): the per-unit links in the dashboard "Plan status" list (3 at 768 and 375) and the film-name
link on the film list card (1 at 768 and 375). Both are now 40px tall at <= 960px. The film detail page itself
had no overflow, axe or tap-target findings at any width.
