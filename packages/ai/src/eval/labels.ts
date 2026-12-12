/**
 * Offline label-agreement harness (backlog item 10). Runs label inference on every play of a
 * coach-labeled fixture through a `LabelInferrer` and scores each answer against the coach's
 * label with the same metric code as the prediction-file harness (`evaluate`).
 *
 * The `mock` inferrer is a test double for this harness only. It answers from an explicit
 * answers file (or abstains on everything) and never produces a label on its own.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LabelKeySchema } from "@footballos/contracts";
import { checkOllama, type FetchLike } from "../ollama/client.js";
import { loadAiConfig } from "../config.js";
import type { LabelFrame, LabelSegmentInput } from "../labeler/types.js";
import type { AssetContext, InferredLabel, LabelKey, PlaySegment } from "../types.js";
import { parsePredictionRows, parseTruthRows } from "./jsonl.js";
import { evaluate } from "./metrics.js";
import type { EvalReport, PredictionRow, TruthRow } from "./types.js";

/** One play of a fixture: the segment, and the asset context the model is told about. */
export interface EvalPlay {
  segment: Pick<PlaySegment, "id" | "assetId" | "startSec" | "endSec"> & { gameId: string };
  context: AssetContext;
}

export interface LabelFixture {
  /** Directory the fixture was read from (as given). */
  dir: string;
  plays: EvalPlay[];
  /** Coach labels; `value: null` means the coach marked it unknown and it is not scored. */
  truth: TruthRow[];
}

/** The part of a label inferrer the harness uses. `VisionLabeler` satisfies it structurally. */
export interface LabelInferrer {
  labelSegment(input: LabelSegmentInput): Promise<{ labels: InferredLabel[] }>;
}

export type LabelEvalProvider = "mock" | "ollama";

export interface LabelEvalResult {
  provider: LabelEvalProvider;
  /** Fixture directory as given on the command line (or the default). */
  fixture: { dir: string; games: number; plays: number; truthRows: number };
  /** Keys asked of the model: the keys present in the coach labels, in schema order. */
  keys: LabelKey[];
  report: EvalReport;
}

interface BundleFile {
  assets: { id: string; analyzedTeam: AssetContext["analyzedTeam"]; analyzedUnit: AssetContext["analyzedUnit"] }[];
  segments: { id: string; gameId: string; assetId: string; startSec: number; endSec: number }[];
}

/** Read `bundle.json` (plays) and `coach.jsonl` (truth) from a Hudl-style fixture directory. */
export function loadLabelFixture(dir: string): LabelFixture {
  const bundle = JSON.parse(readFileSync(join(dir, "bundle.json"), "utf8")) as BundleFile;
  const assets = new Map(bundle.assets.map((a) => [a.id, a]));
  const plays: EvalPlay[] = bundle.segments.map((s) => {
    const asset = assets.get(s.assetId);
    if (!asset) throw new Error(`segment ${s.id} refers to unknown asset ${s.assetId}`);
    return {
      segment: { id: s.id, assetId: s.assetId, gameId: s.gameId, startSec: s.startSec, endSec: s.endSec },
      // The fixtures carry no camera perspective, so the model is told "other".
      context: { analyzedTeam: asset.analyzedTeam, analyzedUnit: asset.analyzedUnit, perspective: "other", teamCues: null },
    };
  });
  const truth = parseTruthRows(readFileSync(join(dir, "coach.jsonl"), "utf8"));
  return { dir, plays, truth };
}

/** The label keys present in the coach labels, validated against the contract, in schema order. */
export function labelKeysFrom(truth: TruthRow[]): LabelKey[] {
  const present = new Set(truth.map((t) => t.key));
  for (const key of present) {
    if (!LabelKeySchema.safeParse(key).success) throw new Error(`coach label key "${key}" is not a contract label key`);
  }
  return LabelKeySchema.options.filter((k) => present.has(k));
}

/**
 * Run the inferrer on every play and score the answers. A thrown error aborts the run: a failed
 * call is never counted as an abstention.
 */
export async function runLabelEval(
  fixture: LabelFixture,
  opts: { provider: LabelEvalProvider; inferrer: LabelInferrer; frames: (play: EvalPlay) => LabelFrame[] },
): Promise<LabelEvalResult> {
  const playIds = new Set(fixture.plays.map((p) => p.segment.id));
  const unknown = fixture.truth.find((t) => !playIds.has(t.segmentId));
  if (unknown) throw new Error(`coach label refers to segment ${unknown.segmentId} which is not a play in the fixture`);

  const keys = labelKeysFrom(fixture.truth);
  const predictions: PredictionRow[] = [];
  for (const play of fixture.plays) {
    const out = await opts.inferrer.labelSegment({
      segment: play.segment,
      frames: opts.frames(play),
      context: play.context,
      labelKeys: keys,
      samplingFps: null,
      resolution: "unknown",
    });
    for (const label of out.labels) {
      predictions.push({
        segmentId: play.segment.id,
        gameId: play.segment.gameId,
        key: label.key,
        value: label.inferred.value,
        abstained: label.inferred.abstained,
      });
    }
  }

  const games = [...new Set(fixture.plays.map((p) => p.segment.gameId))].sort();
  const report = evaluate(fixture.truth, predictions, games, []);
  return {
    provider: opts.provider,
    fixture: { dir: fixture.dir, games: games.length, plays: fixture.plays.length, truthRows: fixture.truth.length },
    keys,
    report,
  };
}

/**
 * Mock inferrer: answers each requested key from `answers` (rows of the prediction format) and
 * abstains where no answer row exists. It does not decode frames and does not look at the
 * coach labels.
 */
export function createMockInferrer(answers: PredictionRow[] = []): LabelInferrer {
  const index = new Map(answers.map((a) => [`${a.segmentId}\u0000${a.key}`, a]));
  return {
    async labelSegment(input) {
      const labels: InferredLabel[] = input.labelKeys.map((key) => {
        const a = index.get(`${input.segment.id}\u0000${key}`);
        const abstained = !a || a.abstained || a.value === null;
        return {
          key,
          inferred: {
            value: abstained ? null : (a!.value as string),
            abstained,
            rationale: abstained ? "mock: no answer supplied for this key" : "mock: answer from the mock answers file",
            evidence: abstained ? [] : [{ assetId: input.segment.assetId, atSec: input.frames[0]!.atSec, toSec: null, frameIndex: 0, note: null }],
            uncertainty: abstained ? null : "low",
          },
        };
      });
      return { labels };
    },
  };
}

/** A placeholder frame for the mock, which never decodes it. */
export const MOCK_FRAME_BASE64 = Buffer.from("mock-frame-not-decoded").toString("base64");
export function mockFrames(play: EvalPlay): LabelFrame[] {
  return [{ atSec: play.segment.startSec, jpegBase64: MOCK_FRAME_BASE64 }];
}

const pct = (x: number | null): string => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);

/** Fixed-width table: one row per key. `n` is the sample size (coach-labeled plays with a value). */
export function formatLabelTable(result: LabelEvalResult): string {
  const lines: string[] = [];
  lines.push(`provider ${result.provider} · fixture ${result.fixture.dir} · ${result.fixture.games} games · ${result.fixture.plays} plays · ${result.fixture.truthRows} coach rows`);
  lines.push("");
  lines.push("key                          n   answered  agree(answered)  agree(all n)  abstain  error");
  for (const m of result.report.perKey) {
    lines.push(
      `${m.key.padEnd(24)} ${String(m.n).padStart(4)} ${String(m.predicted).padStart(10)}  ${pct(m.accuracyOnPredicted).padStart(15)}  ${pct(m.usableCoverage).padStart(12)}  ${pct(m.abstentionRate).padStart(7)}  ${pct(m.errorRate).padStart(5)}`,
    );
  }
  lines.push("");
  lines.push("agree(answered) = correct / answered · agree(all n) = correct / n · abstain = (abstained + missing) / n · error = wrong / n");
  return lines.join("\n");
}

export interface LabelEvalCliArgs {
  provider: LabelEvalProvider | null;
  fixtures: string;
  out: string | null;
  mockAnswers: string | null;
}

export const LABEL_EVAL_USAGE = `usage: eval-labels --provider mock|ollama [--fixtures packages/ai/test/fixtures/hudl]
       [--mock-answers answers.jsonl] [--out report.json]

--provider mock     offline test double; answers come only from --mock-answers (rows as in predictions.jsonl),
                    every key without a row is an abstention. No model runs.
--provider ollama   local Ollama server (OLLAMA_HOST, FOOTBALLOS_AI_MODEL). Fails if the server is unreachable.
                    The Hudl fixtures have no video frames, so a live run is not yet possible (see docs/ai/LABEL_AGREEMENT_EVAL.md).`;

export function parseLabelEvalArgs(argv: string[]): LabelEvalCliArgs {
  const args: LabelEvalCliArgs = { provider: null, fixtures: "test/fixtures/hudl", out: null, mockAnswers: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value\n${LABEL_EVAL_USAGE}`);
      return v;
    };
    switch (a) {
      case "--provider": {
        const v = next();
        if (v !== "mock" && v !== "ollama") throw new Error(`--provider must be mock or ollama, got ${JSON.stringify(v)}\n${LABEL_EVAL_USAGE}`);
        args.provider = v;
        break;
      }
      case "--fixtures": args.fixtures = next(); break;
      case "--out": args.out = next(); break;
      case "--mock-answers": args.mockAnswers = next(); break;
      case "--help":
      case "-h":
        throw new Error(LABEL_EVAL_USAGE);
      default:
        throw new Error(`unknown argument ${a}\n${LABEL_EVAL_USAGE}`);
    }
  }
  if (!args.provider) throw new Error(`--provider is required\n${LABEL_EVAL_USAGE}`);
  if (args.provider === "ollama" && args.mockAnswers) throw new Error(`--mock-answers only applies to --provider mock\n${LABEL_EVAL_USAGE}`);
  return args;
}

export interface LabelEvalCliDeps {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  stdout?: (text: string) => void;
  stderr?: (text: string) => void;
  /** Written by `--out` (default: `fs.writeFileSync`). */
  writeFile?: (path: string, text: string) => void;
  /** Reads a file given by `--mock-answers` (default: `fs.readFileSync`). */
  readFile?: (path: string) => string;
}

/** CLI entry: returns the exit code. 0 = run completed; 1 = run failed (honestly); 2 = bad usage. */
export async function runLabelEvalCli(argv: string[], deps: LabelEvalCliDeps = {}): Promise<number> {
  const stdout = deps.stdout ?? ((t: string) => console.log(t));
  const stderr = deps.stderr ?? ((t: string) => console.error(t));
  const writeFile = deps.writeFile ?? ((p: string, t: string) => writeFileSync(p, t));
  const readFile = deps.readFile ?? ((p: string) => readFileSync(p, "utf8"));

  let args: LabelEvalCliArgs;
  try {
    args = parseLabelEvalArgs(argv);
  } catch (err) {
    stderr((err as Error).message);
    return 2;
  }

  try {
    const fixture = loadLabelFixture(args.fixtures);
    if (args.provider === "ollama") {
      const config = loadAiConfig(deps.env ?? process.env);
      const status = await checkOllama(config, deps.fetchImpl);
      if (!status.ok) {
        throw new Error(`ollama provider unavailable: ${status.message}. No result was produced; no fallback was used.`);
      }
      throw new Error("ollama provider: the Hudl fixtures contain no video frames, so the model has nothing to label. A live run needs a frame source first. No result was produced.");
    }
    const answers = args.mockAnswers ? parsePredictionRows(readFile(args.mockAnswers)) : [];
    const result = await runLabelEval(fixture, { provider: "mock", inferrer: createMockInferrer(answers), frames: mockFrames });
    stdout(formatLabelTable(result));
    if (args.out) {
      writeFile(args.out, JSON.stringify(result, null, 2) + "\n");
      stdout(`\nJSON written to ${args.out}`);
    }
    return 0;
  } catch (err) {
    stderr(`eval-labels failed: ${(err as Error).message}`);
    return 1;
  }
}
