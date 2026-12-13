# Story brief: V2-S2 Review queue (done, kept for the record)

Release/slice: slice 2. Status: built on feat/v2-design at `7ffe30c`.

Goal: a coach confirms AI-proposed labels faster by keyboard than by editing each cell.
Files changed: film/ReviewQueue.tsx, film/review.ts, pages/AssetPage.tsx, styles/shell.css, tests/film/reviewQueue.test.tsx.
Must not touch: packages/contracts, api.
Acceptance criteria:
- A accepts, R rejects, C changes, S skips; keys work only while the card has focus and ignore held keys.
- Reject/change of a model value requires a reason; an abstention cannot be accepted.
- Unsure, very unsure and abstained items come first; each shows a shape and a word, not colour alone.
- Nothing is final until the API call succeeds; version conflicts reload and say so.
- Per-visit median time is shown, labelled "this visit only, not saved"; nothing is sent anywhere.
Verification: typecheck, `npm test`, build; fake-API preview screenshot.
Open: undo is not built (backlog item); real coach timing vs manual baseline is not measured yet.
