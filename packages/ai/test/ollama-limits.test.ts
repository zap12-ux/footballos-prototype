import { describe, expect, it } from "vitest";
import { OllamaClient, type OllamaChatParams } from "../src/index.js";

const params = (over: Partial<OllamaChatParams> = {}): OllamaChatParams => ({
  model: "m", system: "s", prompt: "p", images: [], format: {}, numPredict: 10, keepAlive: "10m", ...over,
});

function fakeServer() {
  let active = 0;
  let peak = 0;
  const bodies: Array<{ options: Record<string, unknown> }> = [];
  const fetchImpl = (async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(JSON.parse(String(init?.body)));
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    return new Response(JSON.stringify({ model: "m", message: { content: "{}" }, done_reason: "stop" }), { status: 200 });
  }) as never;
  return { fetchImpl, bodies, peak: () => peak };
}

describe("ollama limits", () => {
  it("runs one chat at a time per host, across clients", async () => {
    const s = fakeServer();
    const a = new OllamaClient({ host: "http://limits-a:1", fetchImpl: s.fetchImpl, maxConcurrent: 1 });
    const b = new OllamaClient({ host: "http://limits-a:1", fetchImpl: s.fetchImpl, maxConcurrent: 1 });
    await Promise.all([a.chat(params()), b.chat(params()), a.chat(params()), b.chat(params())]);
    expect(s.peak()).toBe(1);
    expect(s.bodies).toHaveLength(4);
  });

  it("allows the configured concurrency", async () => {
    const s = fakeServer();
    const c = new OllamaClient({ host: "http://limits-b:1", fetchImpl: s.fetchImpl, maxConcurrent: 2 });
    await Promise.all([1, 2, 3, 4].map(() => c.chat(params())));
    expect(s.peak()).toBe(2);
  });

  it("sends num_thread only when set", async () => {
    const s = fakeServer();
    const c = new OllamaClient({ host: "http://limits-c:1", fetchImpl: s.fetchImpl });
    await c.chat(params());
    await c.chat(params({ numThread: 3 }));
    expect(s.bodies[0]!.options).not.toHaveProperty("num_thread");
    expect(s.bodies[1]!.options.num_thread).toBe(3);
  });
});
