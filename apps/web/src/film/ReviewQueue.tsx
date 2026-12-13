import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Api } from '../api/api';
import { ApiError } from '../api/api';
import { describeError } from '../api/hooks';
import { LABEL_KEY_LABELS, type Label, type PlaySegment } from '../api/contracts';
import { formatSeconds } from '../components/shell/ui';
import { certaintyMark, median, playNumber, reviewQueueOrder, type SeekPlan } from './review';

interface Props {
  api: Api;
  labels: Label[];
  segments: PlaySegment[];
  canEdit: boolean;
  onSeek: (sec: number) => SeekPlan;
  onChanged: () => void;
}

function timingSummary(timings: Timing[]): string {
  const count = (d: Timing['decision']) => timings.filter((t) => t.decision === d).length;
  const med = median(timings.filter((t) => t.decision !== 'skipped').map((t) => t.ms / 1000));
  return `Review queue, this visit: ${timings.length - count('skipped')} decisions (${count('accepted')} accepted, ${count('rejected')} rejected, ${count('corrected')} changed), ${count('skipped')} skipped, median ${med === null ? 'n/a' : med.toFixed(1) + ' s'} per decision. Measured in the browser on this visit only; includes time spent watching film.`;
}

/** Seconds a decision waits before it is saved, so a slip can be undone. */
const UNDO_SECONDS = 6;

type Mode = 'idle' | 'reject' | 'change';
interface Held {
  label: Label;
  decision: 'accepted' | 'rejected' | 'corrected';
  input: { value: string | null; reason: string };
  ms: number;
}
interface Timing {
  decision: 'accepted' | 'rejected' | 'corrected' | 'skipped';
  ms: number;
}

/**
 * Review queue (v2): one model-proposed label at a time with Accept (A), Reject (R), Change (C)
 * and Skip (S). Shortcuts only work while focus is inside the card (WCAG 2.1.4), so they never
 * fire while typing elsewhere. Rejecting or changing an existing model value needs a short reason,
 * the same rule as the label panel. Timings are kept for this visit only and are never sent anywhere.
 */
export function ReviewQueue({ api, labels, segments, canEdit, onSeek, onChanged }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('idle');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [timings, setTimings] = useState<Timing[]>([]);
  const shownAt = useRef(Date.now());
  const card = useRef<HTMLDivElement>(null);
  const startBtn = useRef<HTMLButtonElement>(null);
  const clearMsg = useRef<HTMLParagraphElement>(null);
  // id -> version of labels decided this visit (held or saved): hidden from the queue until the reload shows them reviewed.
  const [hidden, setHidden] = useState<Map<string, number>>(new Map());
  const [saving, setSaving] = useState(0);
  const [held, setHeld] = useState<Held | null>(null);
  const heldRef = useRef<Held | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef({ api, onChanged });
  latest.current = { api, onChanged };
  const [note, setNote] = useState<string | null>(null);
  const wasOpen = useRef(false);

  const queue = useMemo(() => {
    const ordered = reviewQueueOrder(labels, segments).filter((l) => hidden.get(l.id) !== l.version);
    const skipSet = new Set(skipped);
    return [...ordered.filter((l) => !skipSet.has(l.id)), ...ordered.filter((l) => skipSet.has(l.id))];
  }, [labels, segments, skipped, hidden]);
  const current = queue[0] ?? null;
  const segment = current ? segments.find((s) => s.id === current.segmentId) ?? null : null;
  const done = timings.filter((t) => t.decision !== 'skipped').length + (held ? 1 : 0) + saving;
  const total = done + queue.length;

  // A new item starts a new timer, resets the form and takes keyboard focus.
  useEffect(() => {
    shownAt.current = Date.now();
    setMode('idle');
    setValue('');
    setReason('');
    if (open) (card.current ?? clearMsg.current)?.focus();
  }, [current?.id, open]);

  // Closing the queue returns focus to its Start button.
  useEffect(() => {
    if (wasOpen.current && !open) startBtn.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // Saves a held decision. Runs one at a time so versions and the reload stay in order.
  function commit(h: Held) {
    setSaving((n) => n + 1);
    chain.current = chain.current.then(async () => {
      try {
        await latest.current.api.labels.correct(h.label.id, {
          accepted: { value: h.input.value, status: h.decision },
          reason: h.input.reason || undefined,
          expectedVersion: h.label.version,
        });
        setTimings((t) => [...t, { decision: h.decision, ms: h.ms }]);
      } catch (e) {
        // Not saved: put the label back in the queue and say so.
        setHidden((m) => {
          const n = new Map(m);
          n.delete(h.label.id);
          return n;
        });
        setError(e instanceof ApiError && e.status === 409 ? 'A label changed elsewhere and was not saved. It has been reloaded; decide again.' : `A decision was not saved (${describeError(e)}). It is back in the queue.`);
      }
      setSaving((n) => n - 1);
      latest.current.onChanged();
    });
  }

  function flushHeld() {
    const h = heldRef.current;
    if (!h) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    heldRef.current = null;
    setHeld(null);
    commit(h);
  }

  function undo() {
    const h = heldRef.current;
    if (!h) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    heldRef.current = null;
    setHeld(null);
    setHidden((m) => {
      const n = new Map(m);
      n.delete(h.label.id);
      return n;
    });
    setTimeout(() => card.current?.focus(), 0);
    setNote(`Undone. Nothing was saved for play ${segments.find((x) => x.id === h.label.segmentId) ? playNumber(segments.find((x) => x.id === h.label.segmentId)!) : '?'}.`);
  }

  // Leaving with a decision still held saves it (closing the queue or the page section), and a tab close warns first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (heldRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      const h = heldRef.current;
      if (h) {
        heldRef.current = null;
        if (timer.current) clearTimeout(timer.current);
        void latest.current.api.labels.correct(h.label.id, { accepted: { value: h.input.value, status: h.decision }, reason: h.input.reason || undefined, expectedVersion: h.label.version }).then(() => latest.current.onChanged(), () => undefined);
      }
    };
  }, []);

  if (!canEdit) return null;
  const pendingCount = reviewQueueOrder(labels, segments).filter((l) => hidden.get(l.id) !== l.version).length;

  if (!open) {
    return (
      <section className="review-queue card" aria-labelledby={`${id}-h`}>
        <h3 id={`${id}-h`}>Review queue</h3>
        <p className="small muted">
          {pendingCount === 0 ? 'Nothing is waiting: every model proposal has been reviewed.' : `${pendingCount} model proposal${pendingCount === 1 ? '' : 's'} waiting. Unsure ones come first. Keys: A accept, R reject, C change, S skip.`}
        </p>
        <button type="button" className="primary" ref={startBtn} disabled={pendingCount === 0} onClick={() => setOpen(true)}>
          Start review
        </button>
      </section>
    );
  }

  const ms = () => Date.now() - shownAt.current;
  const canAccept = !!current?.inferred && !current.inferred.abstained;
  const overrides = Boolean(current?.inferred?.value);

  function decide(decision: 'accepted' | 'rejected' | 'corrected') {
    if (!current) return;
    if (decision !== 'accepted' && overrides && reason.trim() === '') {
      setError('Add a short reason, for example what you saw on the film.');
      return;
    }
    if (decision === 'corrected' && value.trim() === '') {
      setError('Enter the correct value.');
      return;
    }
    flushHeld();
    setNote(null);
    const h: Held = { label: current, decision, input: { value: decision === 'corrected' ? value.trim() : null, reason: reason.trim() }, ms: ms() };
    setError(null);
    setHidden((m) => new Map(m).set(current.id, current.version));
    heldRef.current = h;
    setHeld(h);
    timer.current = setTimeout(flushHeld, UNDO_SECONDS * 1000);
  }

  function skip() {
    if (!current) return;
    if (queue.length < 2) {
      setNote('This is the last item. Decide on it, or close the queue.');
      return;
    }
    setNote(null);
    setError(null);
    setTimings((t) => [...t, { decision: 'skipped', ms: ms() }]);
    setSkipped((s) => [...s, current.id]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    if (e.repeat) {
      if (['a', 'r', 'c', 's', 'u'].includes(e.key.toLowerCase())) e.preventDefault();
      return;
    }
    if (el.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) {
      if (e.key === 'Escape' && mode !== 'idle') {
        setMode('idle');
        card.current?.focus();
      }
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 'a' && canAccept && mode === 'idle') decide('accepted');
    else if (k === 'r') setMode('reject');
    else if (k === 'c') setMode('change');
    else if (k === 's' && mode === 'idle') skip();
    else if (k === 'u' && held) undo();
    else if (e.key === 'Escape') setMode('idle');
    else return;
    e.preventDefault();
  }

  const times = timings.filter((t) => t.decision !== 'skipped').map((t) => t.ms / 1000);
  const med = median(times);
  const mark = current ? certaintyMark(current) : null;

  return (
    <section className="review-queue card" aria-labelledby={`${id}-h`}>
      <div className="asset-head">
        <h3 id={`${id}-h`}>Review queue</h3>
        <button type="button" className="link" onClick={() => {
            flushHeld();
            setOpen(false);
          }}>
          Close
        </button>
      </div>
      <progress className="rq-progress" max={Math.max(total, 1)} value={done} aria-label="Review progress" />
      <p className="small muted" role="status">
        {done} of {total} reviewed this visit{med !== null ? ` · median ${med.toFixed(1)} s per decision (this visit only, not saved)` : ''}
      </p>
      {held ? (
        <p className="rq-held" role="status" data-testid="rq-held">
          {held.decision === 'accepted' ? 'Accepted' : held.decision === 'rejected' ? 'Rejected' : 'Changed'}: {LABEL_KEY_LABELS[held.label.key]}. Saves in {UNDO_SECONDS} s unless you undo.{' '}
          <button type="button" onClick={undo}>
            Undo <kbd>U</kbd>
          </button>
        </p>
      ) : null}
      {note ? (
        <p className="small muted" role="status">
          {note}
        </p>
      ) : null}
      {timings.length > 0 ? (
        <p className="small">
          <button type="button" className="link" onClick={() => void navigator.clipboard?.writeText(timingSummary(timings)).then(() => setNote('Timing summary copied. It is not saved anywhere else.'), () => setNote('Could not copy. Select the numbers on screen instead.'))}>
            Copy timing summary
          </button>
        </p>
      ) : null}
      {!current ? (
        <p role="status" tabIndex={-1} ref={clearMsg}>
          <strong>Queue clear.</strong> Every model proposal in this film has a decision.
        </p>
      ) : (
        <div ref={card} className="rq-card" role="group" tabIndex={0} onKeyDown={onKeyDown} aria-label="Review card. Press A to accept, R to reject, C to change, S to skip.">
          <div aria-live="polite" aria-atomic="true">
          <p className="eyebrow">
            Play {segment ? playNumber(segment) : '?'} · {LABEL_KEY_LABELS[current.key]}
            {segment ? (
              <>
                {' '}
                ·{' '}
                <button type="button" className="link" onClick={() => onSeek(segment.startSec)}>
                  Play this cut {formatSeconds(segment.startSec)}
                </button>
              </>
            ) : null}
          </p>
          <p className="rq-value">{current.inferred?.abstained ? 'The model abstained: it gave no value.' : current.inferred?.value}</p>
          <p className="status" data-testid="rq-certainty">
            <span aria-hidden="true">{mark?.glyph}</span> {mark?.word}
          </p>
          {current.inferred?.rationale ? <p className="small">{current.inferred.rationale}</p> : null}
          </div>

          {mode !== 'idle' ? (
            <div className="rq-form">
              {mode === 'change' ? (
                <label>
                  Correct value
                  <input type="text" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
                </label>
              ) : null}
              <label>
                {overrides ? 'Reason (required)' : 'Reason (optional)'}
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="What did you see?"
                  aria-invalid={error ? true : undefined}
                  autoFocus={mode === 'reject'}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      decide(mode === 'change' ? 'corrected' : 'rejected');
                    }
                  }}
                />
              </label>
              <div className="btn-row">
                <button type="button" className="primary" onClick={() => decide(mode === 'change' ? 'corrected' : 'rejected')}>
                  {mode === 'change' ? 'Save change' : 'Confirm reject'}
                </button>
                <button type="button" onClick={() => { setMode('idle'); card.current?.focus(); }}>
                  Cancel (Esc)
                </button>
              </div>
            </div>
          ) : (
            <div className="btn-row">
              <button type="button" className="primary" disabled={!canAccept} onClick={() => decide('accepted')} title={canAccept ? undefined : 'The model gave no value to accept'}>
                Accept <kbd>A</kbd>
              </button>
              <button type="button" onClick={() => setMode('reject')}>
                Reject <kbd>R</kbd>
              </button>
              <button type="button" onClick={() => setMode('change')}>
                Change <kbd>C</kbd>
              </button>
              <button type="button" className="link" onClick={skip}>
                Skip <kbd>S</kbd>
              </button>
            </div>
          )}
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
