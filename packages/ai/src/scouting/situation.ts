import { resolveLabelValue } from "../stats/resolve.js";
import type { Label, LabelKey, ReviewBasis } from "../types.js";

export type SituationFilter = "all" | "first_and_ten" | "second_and_long" | "third_and_short";

/** Yards to go: 2nd and long starts here; 3rd and short ends here. */
export const LONG_YARDS = 7;
export const SHORT_YARDS = 3;

function wholeNumber(v: string | null): number | null {
  if (v === null || !/^\d{1,3}$/.test(v)) return null;
  return Number(v);
}

/**
 * Does a play's down and distance fit the filter? Uses the label's effective value under the
 * review basis; a missing, unknown or unparseable down or distance never matches a specific
 * filter (it is left out, not guessed). `all` always matches.
 */
export function matchesSituation(filter: SituationFilter, byKey: Map<LabelKey, Label> | undefined, basis: ReviewBasis): boolean {
  if (filter === "all") return true;
  const down = wholeNumber(resolveLabelValue(byKey?.get("situation_down"), basis).value);
  const dist = wholeNumber(resolveLabelValue(byKey?.get("situation_distance"), basis).value);
  // A distance of 0 (goal-to-go or a model placeholder) is treated as unknown, not as short.
  if (down === null || dist === null || dist < 1) return false;
  switch (filter) {
    case "first_and_ten":
      return down === 1 && dist === 10;
    case "second_and_long":
      return down === 2 && dist >= LONG_YARDS;
    case "third_and_short":
      return down === 3 && dist <= SHORT_YARDS;
  }
}
