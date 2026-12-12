import os from "node:os";
import { createCpuSampler } from "./cpu.js";
import { Governor } from "./governor.js";
import { defaultNumThread, DEFAULT_OLLAMA_LIMITS, ollamaServeEnv, validateLimits } from "./ollama-limits.js";
import { processAgent } from "./process-agent.js";

const [cmd, ...args] = process.argv.slice(2);

if (cmd === "ollama-env") {
  const limits = { ...DEFAULT_OLLAMA_LIMITS, numThread: defaultNumThread(os.cpus().length) };
  const errs = validateLimits(limits);
  if (errs.length) { console.error(errs.join("\n")); process.exit(1); }
  for (const [k, v] of Object.entries(ollamaServeEnv(limits))) console.log(`export ${k}=${v}`);
  console.log(`# per-request: options.num_thread=${limits.numThread}`);
} else if (cmd === "run") {
  // agent-governor run [--max-active N] [--interval-ms MS] id:pid[:priority] ...
  let maxActive = 1; let intervalMs = 2000; const specs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--max-active") maxActive = Number(args[++i]);
    else if (args[i] === "--interval-ms") intervalMs = Number(args[++i]);
    else specs.push(args[i]!);
  }
  if (!specs.length || !Number.isInteger(maxActive) || maxActive < 1 || !(intervalMs >= 100)) {
    console.error("usage: agent-governor run [--max-active N] [--interval-ms MS>=100] id:pid[:priority] ..."); process.exit(2);
  }
  const gov = new Governor({ maxActive });
  for (const s of specs) {
    const [id, pid, pri] = s.split(":");
    if (!id || !Number(pid)) { console.error(`bad agent spec: ${s}`); process.exit(2); }
    gov.register(processAgent(id, Number(pid), Number(pri ?? 0)));
  }
  const sample = createCpuSampler();
  const timer = setInterval(() => {
    const r = gov.tick(sample());
    console.log(`cpu=${(r.cpu * 100).toFixed(0)}% slots=${r.slots} running=[${r.running}] paused=[${r.paused}]`);
  }, intervalMs);
  const stop = () => { clearInterval(timer); gov.releaseAll(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop);
} else {
  console.error("usage: agent-governor ollama-env | run ...");
  process.exit(2);
}
