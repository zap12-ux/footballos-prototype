import { describe, expect, it } from "vitest";
import { buildScoutingReport, indexLabels, matchesSituation, type Label, type PlaySegment, type ReportAsset, type ReportGame } from "../src/index.js";

const u = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const TEAM = u(1), OPP = u(2), G = u(3), A = u(4);
const now = () => new Date("2026-10-25T15:00:00.000Z");
let n = 0;

function lab(segmentId: string, key: Label["key"], value: string, status: Label["accepted"]["status"] = "accepted"): Label {
  const inferred = { value, abstained: false, rationale: "seen", evidence: [], uncertainty: "low" as const };
  return { id: u(900 + n++), teamId: TEAM, segmentId, key, inferred, accepted: { value, status, byUserId: null, at: null }, provenanceId: null, version: 1, createdAt: "2026-10-25T00:00:00.000Z", updatedAt: "2026-10-25T00:00:00.000Z" };
}
const seg = (i: number): PlaySegment => ({ id: u(100 + i), teamId: TEAM, assetId: A, gameId: G, index: i, startSec: i * 10, endSec: i * 10 + 5, origin: "proposed", reviewStatus: "accepted", supersededBy: [], version: 1, createdAt: "2026-10-25T00:00:00.000Z", updatedAt: "2026-10-25T00:00:00.000Z" });

// [down, distance]: 0 1st&10, 1 1st&10, 2 2nd&8, 3 2nd&3, 4 3rd&2, 5 3rd&9, 6 down known but distance unknown
const plays: [string, string | null][] = [["1", "10"], ["1", "10"], ["2", "8"], ["2", "3"], ["3", "2"], ["3", "9"], ["1", null]];
const segments = plays.map((_, i) => seg(i));
const labels: Label[] = plays.flatMap(([d, y], i) => [
  lab(u(100 + i), "unit", "offense"),
  lab(u(100 + i), "play_type", i % 2 === 0 ? "run" : "pass"),
  lab(u(100 + i), "situation_down", d),
  ...(y === null ? [] : [lab(u(100 + i), "situation_distance", y)]),
]);
const games: ReportGame[] = [{ id: G, opponentId: OPP }];
const assets: ReportAsset[] = [{ id: A, gameId: G, status: "ready", context: { analyzedTeam: "opponent", analyzedUnit: "offense", perspective: "endzone", teamCues: null } }];
const report = (situation?: Parameters<typeof matchesSituation>[0]) => buildScoutingReport({ teamId: TEAM, opponentId: OPP, unit: "offense", reviewBasis: "reviewed_only", situation, games, assets, segments, labels, now });

describe("matchesSituation", () => {
  const by = (i: number) => indexLabels(labels).get(u(100 + i));
  it("matches each definition and leaves out plays with a missing distance", () => {
    const fits = (f: Parameters<typeof matchesSituation>[0]) => segments.map((_, i) => i).filter((i) => matchesSituation(f, by(i), "reviewed_only"));
    expect(fits("all")).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(fits("first_and_ten")).toEqual([0, 1]);
    expect(fits("second_and_long")).toEqual([2]);
    expect(fits("third_and_short")).toEqual([4]);
  });
  it("does not use an unreviewed model value under reviewed_only", () => {
    const l = [lab(u(100), "situation_down", "3", "inferred"), lab(u(100), "situation_distance", "1", "inferred")];
    const m = indexLabels(l).get(u(100));
    expect(matchesSituation("third_and_short", m, "reviewed_only")).toBe(false);
    expect(matchesSituation("third_and_short", m, "includes_inferred")).toBe(true);
  });
});

describe("buildScoutingReport with a situation filter", () => {
  it("defaults to all plays and echoes the filter", () => {
    expect(report().situation).toBe("all");
    expect(report().sampleSize).toBe(7);
  });
  it("counts only matching plays and recomputes from them", () => {
    const r = report("first_and_ten");
    expect(r.situation).toBe("first_and_ten");
    expect(r.sampleSize).toBe(2);
    for (const f of r.findings) for (const id of f.includedSegmentIds) expect([u(100), u(101)]).toContain(id);
  });
  it("treats distance 0 as unknown and keeps the hash for all plays free of the filter key", () => {
    const m = indexLabels([lab(u(100), "situation_down", "3"), lab(u(100), "situation_distance", "0")]).get(u(100));
    expect(matchesSituation("third_and_short", m, "reviewed_only")).toBe(false);
    expect(report("all").inputsHash).toBe(report().inputsHash);
  });
  it("ignores edits to plays outside the filter and lists only film with matching plays", () => {
    const edited = labels.map((l) => (l.segmentId === u(103) && l.key === "play_type" ? { ...l, id: u(9000), version: 2 } : l));
    const run = (ls: Label[]) => buildScoutingReport({ teamId: TEAM, opponentId: OPP, unit: "offense", reviewBasis: "reviewed_only", situation: "first_and_ten", games, assets, segments, labels: ls, now });
    expect(run(edited).inputsHash).toBe(run(labels).inputsHash);
    expect(report("first_and_ten").games).toEqual([{ gameId: G, assetIds: [A] }]);
  });
  it("changes the inputs hash", () => {
    expect(report("third_and_short").inputsHash).not.toBe(report().inputsHash);
  });
});
