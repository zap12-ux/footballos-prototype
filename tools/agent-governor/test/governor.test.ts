import { describe, expect, it, vi } from "vitest";
import { Governor, type AgentSpec } from "../src/governor.js";
import { utilization } from "../src/cpu.js";
import { DEFAULT_OLLAMA_LIMITS, ollamaServeEnv, validateLimits } from "../src/ollama-limits.js";
import { processAgent } from "../src/process-agent.js";

const agent = (id: string, priority: number): AgentSpec & { log: string[] } => {
  const log: string[] = [];
  return { id, priority, log, pause: () => log.push("pause"), resume: () => log.push("resume") };
};

describe("cpu", () => {
  it("computes utilization", () => {
    expect(utilization({ idle: 0, total: 0 }, { idle: 25, total: 100 })).toBeCloseTo(0.75);
    expect(utilization({ idle: 5, total: 5 }, { idle: 5, total: 5 })).toBe(0);
  });
});

describe("Governor", () => {
  it("runs only the top-priority agent when maxActive is 1", () => {
    const g = new Governor({ minHoldTicks: 0 });
    g.register(agent("a", 1)); g.register(agent("b", 5)); g.register(agent("c", 3));
    const r = g.tick(0.1);
    expect(r.running).toEqual(["b"]);
    expect(r.paused.sort()).toEqual(["a", "c"]);
  });

  it("grows slots with headroom and sheds under load", () => {
    const g = new Governor({ maxActive: 3, minHoldTicks: 0 });
    ["a", "b", "c"].forEach((id, i) => g.register(agent(id, 3 - i)));
    expect(g.tick(0.9).running).toEqual(["a"]);
    expect(g.tick(0.3).running).toHaveLength(2);
    expect(g.tick(0.3).running).toHaveLength(3);
    expect(g.tick(0.95).running).toEqual(["a"]);
  });

  it("holds a slot for minHoldTicks before swapping to a higher priority agent", () => {
    const g = new Governor({ minHoldTicks: 3 });
    g.register(agent("low", 1));
    g.tick(0.1);
    g.register(agent("high", 9));
    expect(g.tick(0.1).running).toEqual(["low"]);
    expect(g.tick(0.1).running).toEqual(["low"]);
    expect(g.tick(0.1).running).toEqual(["high"]);
  });

  it("hands the slot over when an agent unregisters, and releaseAll resumes everyone", () => {
    const g = new Governor({ minHoldTicks: 0 });
    const a = agent("a", 2); const b = agent("b", 1);
    g.register(a); g.register(b);
    g.tick(0.1);
    g.unregister("a");
    expect(g.tick(0.1).running).toEqual(["b"]);
    g.releaseAll();
    expect(b.log.at(-1)).toBe("resume");
  });

  it("rejects low >= high", () => {
    expect(() => new Governor({ low: 0.9, high: 0.5 })).toThrow();
  });
});

describe("ollama limits", () => {
  it("emits serve env and validates", () => {
    expect(ollamaServeEnv()).toEqual({ OLLAMA_NUM_PARALLEL: "1", OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_MAX_QUEUE: "16", OLLAMA_KEEP_ALIVE: "10m" });
    expect(validateLimits(DEFAULT_OLLAMA_LIMITS)).toEqual([]);
    expect(validateLimits({ ...DEFAULT_OLLAMA_LIMITS, numParallel: 0, keepAlive: "soon" })).toHaveLength(2);
  });
});

describe("processAgent", () => {
  it("sends SIGSTOP/SIGCONT and swallows dead-process errors", () => {
    const kill = vi.fn();
    const a = processAgent("x", 42, 0, kill);
    a.pause(); a.resume();
    expect(kill.mock.calls).toEqual([[42, "SIGSTOP"], [42, "SIGCONT"]]);
    expect(() => processAgent("y", 1, 0, () => { throw new Error("ESRCH"); }).pause()).not.toThrow();
  });
});
