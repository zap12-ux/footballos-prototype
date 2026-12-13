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

type Mode = 'idle' | 'reject' | 'change';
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timings, setTimings] = useState<Timing[]>([]);
  const shownAt = useRef(Date.now());
  const card = useRef<HTMLDivElement>(null);
  const startBtn = useRef<HTMLButtonElement>(null);
  const clearMsg = useRef<HTMLParagraphElement>(null);
  // A label+version already sent: blocks a second submit while the reload is still in flight.
  const sent = useRef(new Set<string>());
  const [note, setNote] = useState<string | null>(null);
  const wasOpen = useRef(false);

  const queue = useMemo(() => {
    const ordered = reviewQueueOrder(labels, segments);
    const skipSet = new Set(skipped);
    return [...ordered.filter((l) => !skipSet.has(l.id)), ...ordered.filter((l) => skipSet.has(l.id))];
  }, [labels, segments, skipped]);
  const current = queue[0] ?? null;
  const segment = current ? segments.find((s) => s.id === current.segmentId) ?? null : null;
  const done = timings.filter((t) => t.decision !== 'skipped').length;
  const total = done + queue.length;

  // A new item starts a new timer, resets the form and takes keyboard focus.
  useEffect(() => {
    shownAt.current = Date.now();
    setMode('idle');
    setValue('');
    setReason('');
    setError(null);
    setNote(null);
    if (open) (card.current ?? clearMsg.current)?.focus();
  }, [current?.id, open]);

  // Closing the queue returns focus to its Start button.
  useEffect(() => {
    if (wasOpen.current && !open) startBtn.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!canEdit) return null;
  const pendingCount = reviewQueueOrder(labels, segments).length;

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

  async function decide(decision: 'accepted' | 'rejected' | 'corrected') {
    if (!current || busy) return;
    const sentKey = `${current.id}:${current.version}`;
    if (sent.current.has(sentKey)) return;
    if (decision !== 'accepted' && overrides && reason.trim() === '') {
      setError('Add a short reason, for example what you saw on the film.');
      return;
    }
    if (decision === 'corrected' && value.trim() === '') {
      setError('Enter the correct value.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.labels.correct(current.id, {
        accepted: { value: decision === 'corrected' ? value.trim() : null, status: decision },
        reason: reason.trim() || undefined,
        expectedVersion: current.version,
      });
      sent.current.add(sentKey);
      setTimings((t) => [...t, { decision, ms: ms() }]);
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        onChanged();
        setError('This label changed elsewhere. It has been reloaded; decide again.');
      } else setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  function skip() {
    if (!current || busy) return;
    if (queue.length < 2) {
      setNote('This is the last item. Decide on it, or close the queue.');
      return;
    }
    setTimings((t) => [...t, { decision: 'skipped', ms: ms() }]);
    setSkipped((s) => [...s, current.id]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    if (busy || e.repeat) {
      if (['a', 'r', 'c', 's'].includes(e.key.toLowerCase())) e.preventDefault();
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
    if (k === 'a' && canAccept && mode === 'idle') void decide('accepted');
    else if (k === 'r') setMode('reject');
    else if (k === 'c') setMode('change');
    else if (k === 's' && mode === 'idle') skip();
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
        <button type="button" className="link" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <progress className="rq-progress" max={Math.max(total, 1)} value={done} aria-label="Review progress" />
      <p className="small muted" role="status">
        {done} of {total} reviewed this visit{med !== null ? ` · median ${med.toFixed(1)} s per decision (this visit only, not saved)` : ''}
      </p>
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
          {note ? <p className="small muted" role="status">{note}</p> : null}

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
                      void decide(mode === 'change' ? 'corrected' : 'rejected');
                    }
                  }}
                />
              </label>
              <div className="btn-row">
                <button type="button" className="primary" disabled={busy} onClick={() => void decide(mode === 'change' ? 'corrected' : 'rejected')}>
                  {mode === 'change' ? 'Save change' : 'Confirm reject'}
                </button>
                <button type="button" onClick={() => { setMode('idle'); card.current?.focus(); }}>
                  Cancel (Esc)
                </button>
              </div>
            </div>
          ) : (
            <div className="btn-row">
              <button type="button" className="primary" disabled={!canAccept || busy} onClick={() => void decide('accepted')} title={canAccept ? undefined : 'The model gave no value to accept'}>
                Accept <kbd>A</kbd>
              </button>
              <button type="button" disabled={busy} onClick={() => setMode('reject')}>
                Reject <kbd>R</kbd>
              </button>
              <button type="button" disabled={busy} onClick={() => setMode('change')}>
                Change <kbd>C</kbd>
              </button>
              <button type="button" className="link" disabled={busy} onClick={skip}>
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
