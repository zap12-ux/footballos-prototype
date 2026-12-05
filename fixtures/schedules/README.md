# Schedule fixtures

Fictional team ("Riverbend Ridge Hawks") and opponents; no real people or schools. `expected.json` is the source of
truth; `node fixtures/schedules/build.mjs` regenerates the three files (pdf-lib and @napi-rs/canvas only; bytes are stable).

| File | What it is | Expected import |
| --- | --- | --- |
| `season-schedule.xlsx` | Athletic-department export: merged title and subtitle rows, a blank row, header row, date cells shown as "Fri, Sep 4", AM/PM time cells (one as text), Home/Away and Type columns, a bye week, a scrimmage row, a merged footnote | 11 rows matching `expected.json`, no errors |
| `season-schedule.pdf` | The same table as a text-layer PDF | 11 rows matching `expected.json`, no errors |
| `season-schedule-scan.pdf` | The PDF page rendered to an image and wrapped as an image-only PDF | Refused: "no text layer ... export as Excel or CSV" |

Tests: `apps/api/src/test/schedule-fixtures.test.ts`.
