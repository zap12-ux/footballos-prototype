/**
 * Ollama limits. Ollama runs one model at a time on a small machine; extra parallelism only
 * splits CPU across requests. These settings keep inference serialized and bounded.
 */
export interface OllamaLimits {
  /** Concurrent requests per loaded model (OLLAMA_NUM_PARALLEL). */
  numParallel: number;
  /** Models resident at once (OLLAMA_MAX_LOADED_MODELS). */
  maxLoadedModels: number;
  /** Queued requests before Ollama returns 503 (OLLAMA_MAX_QUEUE). */
  maxQueue: number;
  /** Model keep-alive (OLLAMA_KEEP_ALIVE), e.g. "10m". */
  keepAlive: string;
  /** CPU threads per inference call (`options.num_thread`); undefined lets Ollama choose. */
  numThread?: number;
}

export const DEFAULT_OLLAMA_LIMITS: Readonly<OllamaLimits> = Object.freeze({
  numParallel: 1,
  maxLoadedModels: 1,
  maxQueue: 16,
  keepAlive: "10m",
});

/** Environment for `ollama serve` that enforces the limits. */
export function ollamaServeEnv(limits: OllamaLimits = DEFAULT_OLLAMA_LIMITS): Record<string, string> {
  return {
    OLLAMA_NUM_PARALLEL: String(limits.numParallel),
    OLLAMA_MAX_LOADED_MODELS: String(limits.maxLoadedModels),
    OLLAMA_MAX_QUEUE: String(limits.maxQueue),
    OLLAMA_KEEP_ALIVE: limits.keepAlive,
  };
}

/** Per-request `options` to merge into an Ollama call. */
export function ollamaRequestOptions(limits: OllamaLimits = DEFAULT_OLLAMA_LIMITS): { num_thread?: number } {
  return limits.numThread === undefined ? {} : { num_thread: limits.numThread };
}

/** Default thread budget: all but one core, at least 1. */
export function defaultNumThread(cores: number): number {
  return Math.max(1, cores - 1);
}

/** Validate limits; returns a list of problems (empty if fine). */
export function validateLimits(l: OllamaLimits): string[] {
  const errs: string[] = [];
  for (const k of ["numParallel", "maxLoadedModels", "maxQueue"] as const) {
    if (!Number.isInteger(l[k]) || l[k] < 1) errs.push(`${k} must be an integer >= 1`);
  }
  if (l.numThread !== undefined && (!Number.isInteger(l.numThread) || l.numThread < 1)) errs.push("numThread must be an integer >= 1");
  if (!/^\d+(ms|s|m|h)$/.test(l.keepAlive) && l.keepAlive !== "-1") errs.push("keepAlive must look like 10m, 30s, 1h or -1");
  return errs;
}
