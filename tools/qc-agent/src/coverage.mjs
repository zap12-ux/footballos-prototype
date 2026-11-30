/**
 * Per-check coverage across all runs. A scan can cover only some checks (`--checks ci`), so freshness
 * must be judged per check, never from the latest run alone.
 * Returns Map(checkId -> { rec, run }) using each check's most recent record, ran or not.
 */
export function latestPerCheck(runs) {
  const out = new Map();
  for (const run of runs) {
    for (const rec of run.checks) out.set(rec.id, { rec, run });
  }
  return out;
}

/**
 * Latest value of every metric across runs, with the previous distinct measurement for trend deltas.
 * Returns Map(name -> { value, run_id, at, prev: { value, run_id, at } | null }).
 */
export function latestMetrics(runs) {
  const out = new Map();
  for (const run of runs) {
    for (const [name, value] of Object.entries(run.metrics ?? {})) {
      const cur = out.get(name);
      const point = { value, run_id: run.id, at: run.ended_at };
      out.set(name, { ...point, prev: cur ? (cur.run_id === run.id ? cur.prev : { value: cur.value, run_id: cur.run_id, at: cur.at }) : null });
    }
  }
  return out;
}
