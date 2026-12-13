import { useEffect, useId, useState } from 'react';

interface Run {
  at: string;
  seconds: number;
  plays: number;
}

const key = (assetId: string) => `footballos.baseline.${assetId}`;

/** m:ss, so a short run does not read as 0.0 min. */
function clock(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(Math.round(sec) % 60).padStart(2, '0')}`;
}

export function secondsPerPlay(run: Pick<Run, 'seconds' | 'plays'>): number | null {
  return run.plays > 0 ? run.seconds / run.plays : null;
}

function load(assetId: string): Run[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key(assetId)) ?? '[]');
    return Array.isArray(raw) ? raw.filter((r) => r && typeof r.seconds === 'number' && typeof r.plays === 'number') : [];
  } catch {
    return [];
  }
}

export function baselineSummary(runs: Run[]): string {
  if (runs.length === 0) return 'No manual-tagging runs recorded on this device.';
  const lines = runs.map((r) => `${r.plays} plays in ${clock(r.seconds)} = ${(r.seconds / r.plays).toFixed(1)} s per play`);
  return `Manual tagging baseline (timed by hand on this device, not synced):\n${lines.join('\n')}`;
}

/**
 * Manual-tagging baseline (T-01): a stopwatch the coach starts before tagging plays by hand, so the
 * review queue has something honest to be compared with. Runs stay in this browser only.
 */
export function ManualBaseline({ assetId }: { assetId: string }) {
  const id = useId();
  const [runs, setRuns] = useState<Run[]>(() => load(assetId));
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [plays, setPlays] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => setRuns(load(assetId)), [assetId]);
  useEffect(() => {
    if (startedAt === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  function stop() {
    const n = Number(plays);
    if (!Number.isInteger(n) || n < 1) {
      setError('Enter how many plays you tagged, as a whole number of 1 or more.');
      return;
    }
    const seconds = Math.max(1, Math.round((Date.now() - (startedAt ?? Date.now())) / 1000));
    const next = [...runs, { at: new Date().toISOString(), seconds, plays: n }];
    localStorage.setItem(key(assetId), JSON.stringify(next));
    setRuns(next);
    setStartedAt(null);
    setPlays('');
    setError(null);
  }

  function clear() {
    localStorage.removeItem(key(assetId));
    setRuns([]);
    setNote('Baseline runs cleared on this device.');
  }

  const elapsed = startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 1000));
  return (
    <section className="review-queue card" aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>Manual tagging baseline</h3>
      <p className="small muted">Time yourself tagging plays by hand so the review queue can be compared fairly. Times stay in this browser and are not sent anywhere.</p>
      {startedAt === null ? (
        <button type="button" onClick={() => { setStartedAt(Date.now()); setNow(Date.now()); setNote(null); }}>
          Start timer
        </button>
      ) : (
        <div className="rq-form">
          <p role="timer" aria-live="off">
            Timing: {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
          </p>
          <label htmlFor={`${id}-n`}>
            Plays tagged
            <input id={`${id}-n`} type="text" inputMode="numeric" value={plays} onChange={(e) => setPlays(e.target.value)} aria-invalid={error ? true : undefined} />
          </label>
          <div className="btn-row">
            <button type="button" className="primary" onClick={stop}>
              Stop and save
            </button>
            <button type="button" className="link" onClick={() => { setStartedAt(null); setError(null); }}>
              Discard
            </button>
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </div>
      )}
      {runs.length > 0 ? (
        <>
          <ul className="small" data-testid="baseline-runs">
            {runs.map((r, i) => (
              <li key={i}>
                {r.plays} plays in {clock(r.seconds)}: {(r.seconds / r.plays).toFixed(1)} s per play
              </li>
            ))}
          </ul>
          <p className="small">
            <button type="button" className="link" onClick={() => void navigator.clipboard?.writeText(baselineSummary(runs)).then(() => setNote('Baseline copied.'), () => setNote('Could not copy.'))}>
              Copy baseline summary
            </button>{' '}
            <button type="button" className="link" onClick={clear}>
              Clear runs
            </button>
          </p>
        </>
      ) : null}
      {note ? <p className="small muted" role="status">{note}</p> : null}
    </section>
  );
}
