# Ollama-down run (backlog 1), 2026-12-12

Setup: API started with `OLLAMA_HOST=http://127.0.0.1:11499` (closed port, environment variable only; `apps/api/.env` untouched). Web on Vite 5178. Seeded with the sweep helpers (`tests/e2e/sweep-seed.mjs`). Driven in Google Chrome (Playwright-core from `~/.fos-playwright`), 1280x860 viewport. Throwaway credentials, memory only.

## Film asset page (`asset-infer-ollama-down.png`)
- Uploaded `fixtures/media/clips/play-2.mp4` through Our Team Film, opened the asset, clicked "Run inference".
- Shown: callout "The AI model did not return labels. unreachable: Ollama is not reachable at http://127.0.0.1:11499 (OLLAMA_HOST). Start it with `ollama serve` and try again; manual labeling remains available. No label was invented..."
- The inference job row reports failed (not "Succeeded"). The label table stays editable by hand.

## Playbook extraction row (`playbook-extraction-ollama-down.png`)
- Uploaded `fixtures/documents/demo-scan.pdf` on the Playbook page.
- Before the fix: the row showed status "Review" with proposals from OCR and no mention that the model was down.
- Gap found: the page is image-only, so OCR (`DOCUMENT_OCR=auto`) carried it and the model never ran. The outage was logged server-side but never reached the coach.
- Fix: the extraction now records the preflight failure and prepends a warning to the document's extraction summary: "The AI model was unavailable (unreachable: ...), so no page was read by a model. Proposals come only from the text layer and OCR."
- After the fix, the row shows that warning (screenshot taken after the fix). Status is "Review", not "Succeeded"; the job itself is hidden once it succeeds.

## Not exercised
- Live Ollama (up) path was not run; this is the degraded path only.
