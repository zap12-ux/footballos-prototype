#!/usr/bin/env node
// Offline label-agreement harness (backlog 10). Requires `npm run build -w packages/ai` first (imports from dist).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const distEntry = new URL("../dist/eval/labels.js", import.meta.url);
if (!existsSync(fileURLToPath(distEntry))) {
  console.error("packages/ai is not built. Run: npm run build -w packages/ai");
  process.exit(2);
}
const { runLabelEvalCli } = await import(distEntry.href);
process.exit(await runLabelEvalCli(process.argv.slice(2)));
