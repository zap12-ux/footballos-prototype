export type AgentState = "running" | "paused";

export interface AgentSpec {
  id: string;
  /** Higher runs first. */
  priority: number;
  /** Resume the agent (e.g. SIGCONT or dequeue). */
  resume(): void;
  /** Suspend the agent (e.g. SIGSTOP or hold its queue). */
  pause(): void;
}

export interface GovernorOptions {
  /** Most agents allowed to run at once (default 1: fully concentrated). */
  maxActive?: number;
  /** Above this CPU utilization, shed to one active agent. Default 0.85. */
  high?: number;
  /** Below this, allow growth up to maxActive. Default 0.5. */
  low?: number;
  /** Minimum ticks an agent keeps its slot before it can be swapped out (anti-thrash). Default 3. */
  minHoldTicks?: number;
}

export interface TickResult { cpu: number; slots: number; running: string[]; paused: string[] }

interface Entry { spec: AgentSpec; state: AgentState; held: number }

/**
 * Concentrates CPU: at most `slots` agents run; the rest are paused. Slots shrink when the
 * host is saturated and grow back when it has headroom. Switching respects priority, with a
 * hold time so agents are not swapped every tick.
 */
export class Governor {
  private readonly agents = new Map<string, Entry>();
  private slots: number;
  private readonly maxActive: number;
  private readonly high: number;
  private readonly low: number;
  private readonly minHold: number;

  constructor(opts: GovernorOptions = {}) {
    this.maxActive = Math.max(1, opts.maxActive ?? 1);
    this.high = opts.high ?? 0.85;
    this.low = opts.low ?? 0.5;
    this.minHold = opts.minHoldTicks ?? 3;
    if (this.low >= this.high) throw new Error("low must be below high");
    this.slots = this.maxActive;
  }

  register(spec: AgentSpec): void {
    // New agents wait for a slot: they start paused and the next tick resumes the chosen ones.
    this.agents.set(spec.id, { spec, state: "paused", held: 0 });
    spec.pause();
  }

  /** Agent finished or exited; frees its slot. */
  unregister(id: string): void {
    this.agents.delete(id);
  }

  setPriority(id: string, priority: number): void {
    const e = this.agents.get(id);
    if (e) e.spec.priority = priority;
  }

  tick(cpu: number): TickResult {
    if (cpu >= this.high) this.slots = 1;
    else if (cpu <= this.low) this.slots = Math.min(this.maxActive, this.slots + 1);

    const all = [...this.agents.values()];
    for (const e of all) e.held++;
    // Currently running agents that are inside their hold window keep their slot.
    const sticky = all.filter((e) => e.state === "running" && e.held < this.minHold).sort(byPriority);
    const rest = all.filter((e) => !sticky.includes(e)).sort((a, b) => byPriority(a, b) || runningFirst(a, b));
    const chosen = new Set([...sticky, ...rest].slice(0, this.slots));

    for (const e of all) {
      if (chosen.has(e) && e.state === "paused") { e.state = "running"; e.held = 0; e.spec.resume(); }
      else if (!chosen.has(e) && e.state === "running") { e.state = "paused"; e.held = 0; e.spec.pause(); }
    }
    return {
      cpu,
      slots: this.slots,
      running: all.filter((e) => e.state === "running").map((e) => e.spec.id),
      paused: all.filter((e) => e.state === "paused").map((e) => e.spec.id),
    };
  }

  /** Resume everything (call on shutdown so no agent is left frozen). */
  releaseAll(): void {
    for (const e of this.agents.values()) { if (e.state === "paused") { e.state = "running"; e.spec.resume(); } }
  }
}

const byPriority = (a: Entry, b: Entry): number => b.spec.priority - a.spec.priority;
const runningFirst = (a: Entry, b: Entry): number => Number(b.state === "running") - Number(a.state === "running");
