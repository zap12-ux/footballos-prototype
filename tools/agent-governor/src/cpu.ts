import os from "node:os";

export interface CpuTimes { idle: number; total: number }

/** Sum of per-core CPU times since boot (ms). */
export function readCpuTimes(cpus: os.CpuInfo[] = os.cpus()): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

/** Utilization 0..1 between two readings; 0 if no time elapsed. */
export function utilization(prev: CpuTimes, next: CpuTimes): number {
  const total = next.total - prev.total;
  if (total <= 0) return 0;
  const busy = total - (next.idle - prev.idle);
  return Math.min(1, Math.max(0, busy / total));
}

/** Stateful sampler: each call returns utilization since the previous call. */
export function createCpuSampler(read: () => CpuTimes = readCpuTimes): () => number {
  let prev = read();
  return () => {
    const next = read();
    const u = utilization(prev, next);
    prev = next;
    return u;
  };
}
