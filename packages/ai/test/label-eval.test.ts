/**
 * Offline label-agreement harness (backlog 10). The tiny fixture and the mocked answers below
 * are written out by hand; the expected numbers were worked out on paper from those rows, not
 * read back from the harness. The Hudl fixture is used only for counts and for determinism.
 */
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createMockInferrer,
  loadLabelFixture,
  mockFrames,
  runLabelEval,
  runLabelEvalCli,
  type EvalPlay,
  type LabelFixture,
} from "../src/eval/labels.js";
import type { PredictionRow, TruthRow } from "../src/eval/types.js";

const HUDL = fileURLToPath(new URL("./fixtures/hudl", import.meta.url));

const context = { analyzedTeam: "us", analyzedUnit: "offense", perspective: "other", teamCues: null } as const;
const play = (id: string): EvalPlay => ({
  segment: { id, assetId: "asset_1", gameId: "game_1", startSec: 0, endSec: 10 },
  context,
});

/** Three plays in one game. S2's play_type and hash truths are null, so they are not scored. */
const TINY: LabelFixture = {
  dir: "(inline)",
  plays: [play("S1"), play("S2"), play("S3")],
  truth: [
    { segmentId: "S1", gameId: "game_1", key: "unit", value: "offense" },
    { segmentId: "S1", gameId: "game_1", key: "play_type", value: "run" },
    { segmentId: "S1", gameId: "game_1", key: "hash", value: "left" },
    { segmentId: "S2", gameId: "game_1", key: "unit", value: "offense" },
    { segmentId: "S2", gameId: "game_1", key: "play_type", value: null },
    { segmentId: "S2", gameId: "game_1", key: "hash", value: null },
    { segmentId: "S3", gameId: "game_1", key: "unit", value: "special_teams" },
    { segmentId: "S3", gameId: "game_1", key: "play_type", value: "other" },
    { segmentId: "S3", gameId: "game_1", key: "hash", value: "right" },
  ] satisfies TruthRow[],
};

/**
 * Mocked answers. S1: unit right, play_type wrong, hash abstained. S2: unit right; play_type and
 * hash answered, but their truths are null so they must not count. S3: unit right, play_type and
 * hash abstained. No row for a requested key is an abstention.
 */
const TINY_ANSWERS: PredictionRow[] = [
  { segmentId: "S1", gameId: "game_1", key: "unit", value: "offense", abstained: false },
  { segmentId: "S1", gameId: "game_1", key: "play_type", value: "pass", abstained: false },
  { segmentId: "S1", gameId: "game_1", key: "hash", value: null, abstained: true },
  { segmentId: "S2", gameId: "game_1", key: "unit", value: "offense", abstained: false },
  { segmentId: "S2", gameId: "game_1", key: "play_type", value: "pass", abstained: false },
  { segmentId: "S2", gameId: "game_1", key: "hash", value: "left", abstained: false },
  { segmentId: "S3", gameId: "game_1", key: "unit", value: "special_teams", abstained: false },
  { segmentId: "S3", gameId: "game_1", key: "play_type", value: null, abstained: true },
  { segmentId: "S3", gameId: "game_1", key: "hash", value: null, abstained: true },
];

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) };
}

describe("label agreement harness: hand-worked numbers", () => {
  it("reproduces the expected agreement and abstention on the tiny fixture", async () => {
    const result = await runLabelEval(TINY, { provider: "mock", inferrer: createMockInferrer(TINY_ANSWERS), frames: mockFrames });

    expect(result.keys).toEqual(["unit", "play_type", "hash"]);
    expect(result.report.segmentsEvaluated).toBe(3);
    expect(result.report.leakageCheck.ok).toBe(true);

    const byKey = Object.fromEntries(result.report.perKey.map((m) => [m.key, m]));
    // unit: n=3, all answered, all right.
    expect(byKey.unit).toMatchObject({ n: 3, predicted: 3, abstained: 0, correct: 3, accuracyOnPredicted: 1, abstentionRate: 0, usableCoverage: 1, errorRate: 0 });
    // play_type: n=2 (S1 run, S3 other). S1 answered "pass" (wrong); S3 abstained.
    expect(byKey.play_type).toMatchObject({ n: 2, predicted: 1, abstained: 1, correct: 0, accuracyOnPredicted: 0, abstentionRate: 0.5, usableCoverage: 0, errorRate: 0.5 });
    // hash: n=2 (S1 left, S3 right). Both abstained.
    expect(byKey.hash).toMatchObject({ n: 2, predicted: 0, abstained: 2, correct: 0, accuracyOnPredicted: null, abstentionRate: 1, usableCoverage: 0, errorRate: 0 });
  });

  it("counts a key with no mocked answer as an abstention, never as correct", async () => {
    const result = await runLabelEval(TINY, { provider: "mock", inferrer: createMockInferrer([]), frames: mockFrames });
    for (const m of result.report.perKey) {
      expect(m.predicted).toBe(0);
      expect(m.correct).toBe(0);
      expect(m.abstentionRate).toBe(1);
    }
  });

  it("fails rather than scoring a coach label that names an unknown segment", async () => {
    const bad: LabelFixture = { ...TINY, truth: [...TINY.truth, { segmentId: "S9", gameId: "game_1", key: "unit", value: "offense" }] };
    await expect(runLabelEval(bad, { provider: "mock", inferrer: createMockInferrer(TINY_ANSWERS), frames: mockFrames })).rejects.toThrow(/S9/);
  });
});

describe("label agreement harness: Hudl fixture and CLI", () => {
  it("loads the committed Hudl fixture with its known counts", () => {
    const fixture = loadLabelFixture(HUDL);
    const games = new Set(fixture.plays.map((p) => p.segment.gameId));
    expect(fixture.plays).toHaveLength(477);
    expect(games.size).toBe(5);
    expect(fixture.truth).toHaveLength(3923);
  });

  it("mock run with no answers abstains on every key, with n equal to the scored coach rows", async () => {
    const fixture = loadLabelFixture(HUDL);
    const result = await runLabelEval(fixture, { provider: "mock", inferrer: createMockInferrer([]), frames: mockFrames });
    const scored = fixture.truth.filter((t) => t.value !== null);
    expect(result.report.perKey.reduce((s, m) => s + m.n, 0)).toBe(scored.length);
    for (const m of result.report.perKey) {
      expect(m.predicted).toBe(0);
      expect(m.abstentionRate).toBe(1);
    }
  });

  it("writes identical JSON on repeated mock runs", async () => {
    const files: string[] = [];
    for (let i = 0; i < 2; i++) {
      const cap = capture();
      const code = await runLabelEvalCli(["--provider", "mock", "--fixtures", HUDL, "--out", "x.json"], {
        ...cap,
        writeFile: (_p, text) => files.push(text),
      });
      expect(code).toBe(0);
      expect(cap.out.join("\n")).toContain("agree(answered)");
    }
    expect(files).toHaveLength(2);
    expect(files[0]).toBe(files[1]);
  });

  it("the ollama provider fails honestly with a non-zero exit when the server is unreachable", async () => {
    const cap = capture();
    const refused = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) });
    };
    const code = await runLabelEvalCli(["--provider", "ollama", "--fixtures", HUDL], { ...cap, env: { OLLAMA_HOST: "http://127.0.0.1:9" }, fetchImpl: refused });
    expect(code).toBe(1);
    expect(cap.out).toHaveLength(0);
    expect(cap.err.join("\n")).toContain("ollama provider unavailable");
    expect(cap.err.join("\n")).toContain("ollama serve");
  });

  it("rejects bad usage with exit 2", async () => {
    const cases = [[], ["--provider", "claude"], ["--provider", "ollama", "--mock-answers", "a.jsonl"]];
    for (const argv of cases) {
      const cap = capture();
      expect(await runLabelEvalCli(argv, cap)).toBe(2);
    }
  });
});
