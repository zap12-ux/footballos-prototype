# Label agreement harness (backlog 10, offline part)

**No accuracy claim is made until `eval:labels` has run against a real model.** The only run so
far used the `mock` provider, which abstains on every key unless given answers, so its numbers say
nothing about any model. The `ollama` provider cannot produce a result yet (see "Limits").

This harness runs label inference on every play of a coach-labeled fixture and scores each answer
against the coach's label. It reuses the scoring in `packages/ai/src/eval/metrics.ts` (the same code
as the prediction-file harness, `bin/eval.mjs`).

## Command

```
npm run build -w packages/ai
npm run eval:labels -w packages/ai -- --provider mock|ollama [--fixtures DIR] [--mock-answers FILE] [--out FILE]
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--provider` | required | `mock`: offline test double. `ollama`: local Ollama server (`OLLAMA_HOST`, `FOOTBALLOS_AI_MODEL`). |
| `--fixtures` | `test/fixtures/hudl` | Directory with `bundle.json` (plays) and `coach.jsonl` (coach labels). Run from `packages/ai`. |
| `--mock-answers` | none | `mock` only. Rows in the `predictions.jsonl` format (`segmentId, gameId, key, value, abstained`). A key with no row is an abstention. |
| `--out` | none | Also writes the JSON report to this path. |

Exit codes: `0` run completed; `1` run failed (the message says why and that no result was produced);
`2` bad usage.

## Output

Table on stdout, one row per label key, in schema order:

| Column | Meaning |
| --- | --- |
| `n` | Sample size: coach-labeled plays with a non-null value for this key. Coach `null` rows are not scored. |
| `answered` | Plays where the model gave a value (not abstained). |
| `agree(answered)` | correct / answered. `n/a` when nothing was answered. |
| `agree(all n)` | correct / n. Share of coach labels the model got right without an error. |
| `abstain` | (abstained + missing) / n. |
| `error` | wrong / n. |

`--out` writes the same numbers as JSON: `{ provider, fixture: { dir, games, plays, truthRows },
keys, report }`, where `report.perKey[]` holds `n`, `predicted`, `abstained`, `missing`, `correct`,
`accuracyOnPredicted`, `usableCoverage`, `abstentionRate`, `errorRate` and a `confusion` matrix
(truth to prediction counts). Two runs on the same input write identical JSON.

## Behaviour that matters for reading the numbers

- A call that throws aborts the run. A failed call is never counted as an abstention.
- The model is asked only for the keys present in the coach labels (`unit`, `play_type`, …).
- The Hudl fixtures have no video, so each play is given one placeholder frame. The `mock` provider
  never decodes it. The `ollama` provider would need real frames, and none are wired in.
- The fixture's asset context uses `perspective: "other"`, because the export does not record camera angle.
- The `mock` provider is a test double for this harness only. It is not a product mode, and the API
  never reaches it (D-015).

## Limits

- **Ollama path: no live result.** It checks the server first and exits 1 with the reason if the
  server is unreachable. If the server is up, it still exits 1: the Hudl fixtures have no frames to
  send, so a frame source has to be added before a live run. Nothing falls back to the mock.
- The Hudl fixtures are derived from one program's export, and the `summary.json` figures describe
  that data only. Synthetic offsets mean segment times are not real boundaries.
- Live results still need the protocol in `docs/ai/EVALUATION_PLAN.md`.

## Tests

`packages/ai/test/label-eval.test.ts` covers a hand-worked three-play fixture with known mocked answers
(exact n, answered, agreement, abstention, error), the committed Hudl counts (477 plays, 5 games,
3,923 coach rows), byte-identical repeat runs, the unreachable-Ollama failure (exit 1, no output) and
bad usage (exit 2).
