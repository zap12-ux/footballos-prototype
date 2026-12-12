import type { AgentSpec } from "./governor.js";

/** Wrap an OS process as a governed agent: pause = SIGSTOP, resume = SIGCONT. POSIX only. */
export function processAgent(id: string, pid: number, priority = 0, kill: (pid: number, sig: NodeJS.Signals) => void = process.kill): AgentSpec {
  const send = (sig: NodeJS.Signals) => { try { kill(pid, sig); } catch { /* process already exited */ } };
  return { id, priority, pause: () => send("SIGSTOP"), resume: () => send("SIGCONT") };
}
