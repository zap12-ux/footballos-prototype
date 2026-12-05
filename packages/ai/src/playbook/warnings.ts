/**
 * Plain-language warnings for the extraction row. The extractor warns "Page N has no text layer"
 * for every image-only page; once a model has read that page the warning is stale, so it is dropped
 * for read pages only. Pages the model failed on, or never reached, are named instead.
 * No server address or raw error text is ever included.
 */
import type { ProviderUnavailableReason } from "../errors.js";
import type { PageOutcome } from "./types.js";

const WHY: Partial<Record<ProviderUnavailableReason, string>> = {
  truncated_output: "its answer was cut off at the token limit",
  invalid_model_output: "its answer could not be understood",
  network: "it did not answer in time",
  server_error: "the model server reported an error",
  unreachable: "the model server could not be reached",
  model_missing: "the configured model is not installed",
  model_not_vision: "the configured model cannot read images",
  input_rejected: "the page image was refused",
  canceled: "the request was canceled",
};

export const REASONING_ONLY_WARNING = "The model returned reasoning text and no answer, so the model step was stopped. Use an instruct model (for example qwen3-vl:8b-instruct).";

const pagesWord = (n: number) => (n === 1 ? "1 page was" : `${n} pages were`);

export interface PageReadingSummary {
  warnings: string[];
  /** Pages that ended up with neither text nor a model reading. */
  pagesWithoutText: number;
}

export function summarizePageReading(
  extractorWarnings: readonly string[],
  pages: readonly { pageNumber: number; textSource: string }[],
  outcomes: readonly PageOutcome[],
): PageReadingSummary {
  const readByModel = new Set(outcomes.filter((o) => o.basis === "model").map((o) => o.pageNumber));
  const warnings = extractorWarnings.filter((w) => {
    // Also drop an OCR failure line for a page the model then read: it is stale, and it can carry raw error text.
    const m = /^Page (\d+)(?: has no text layer|: OCR failed)/.exec(w);
    return !(m && readByModel.has(Number(m[1])));
  });
  let reasoningOnly = false;
  let notAttempted = 0;
  for (const o of [...outcomes].sort((a, b) => a.pageNumber - b.pageNumber)) {
    if (o.notAttempted) notAttempted++;
    if (!o.modelFailure) continue;
    if (o.modelFailure === "model_reasoning_only") {
      reasoningOnly = true;
      continue;
    }
    const why = WHY[o.modelFailure];
    warnings.push(`Page ${o.pageNumber}: the model could not read this page${why ? ` (${why})` : ""}, so nothing was proposed from it.`);
  }
  if (reasoningOnly) warnings.push(REASONING_ONLY_WARNING);
  if (notAttempted > 0) warnings.push(`${pagesWord(notAttempted)} not attempted.`);
  const pagesWithoutText = pages.filter((p) => p.textSource === "none" && !readByModel.has(p.pageNumber)).length;
  return { warnings, pagesWithoutText };
}
