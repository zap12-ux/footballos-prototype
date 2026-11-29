import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { FocusOnNavigate } from '../app/FocusOnNavigate';
import { ApiError } from '../api/api';
import { createShareApi } from '../api/share';
import { UNIT_LABELS, type SharedPlanResponse } from '../api/contracts';
import { formatDate } from '../components/shell/ui';

type State = { kind: 'loading' } | { kind: 'ready'; plan: SharedPlanResponse } | { kind: 'error'; message: string; retry: boolean };

function errorState(err: unknown): State {
  if (err instanceof ApiError) {
    if (err.status === 404) return { kind: 'error', message: 'This link is not valid. Ask the coach who sent it for a new one.', retry: false };
    if (err.status === 410) {
      const message = err.details.reason === 'revoked' ? 'This link was revoked by the coach. Ask for a new one.' : 'This link has expired. Ask for a new one.';
      return { kind: 'error', message, retry: false };
    }
    if (err.status === 0) return { kind: 'error', message: err.message, retry: true };
  }
  return { kind: 'error', message: 'Something went wrong loading this plan.', retry: true };
}

function formatExpiry(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZoneName: 'short' }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** Signed-out, read-only view of one approved plan version reached by a share link. */
export function SharedPlanPage() {
  const { token = '' } = useParams();
  const api = useMemo(() => createShareApi({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '' }), []);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);

  // Keep the token out of referrers and search indexes while this page is mounted.
  useEffect(() => {
    const added = [
      ['robots', 'noindex'],
      ['referrer', 'no-referrer'],
    ].map(([name, content]) => {
      const m = document.createElement('meta');
      m.name = name!;
      m.content = content!;
      document.head.appendChild(m);
      return m;
    });
    return () => added.forEach((m) => m.remove());
  }, []);

  const load = useCallback(() => {
    let live = true;
    setState({ kind: 'loading' });
    api.getShared(token).then(
      (plan) => live && setState({ kind: 'ready', plan }),
      (err: unknown) => live && setState(errorState(err)),
    );
    return () => {
      live = false;
    };
  }, [api, token]);

  useEffect(() => load(), [load, attempt]);

  useEffect(() => {
    if (state.kind !== 'loading') heading.current?.focus({ preventScroll: true });
  }, [state.kind]);

  const plan = state.kind === 'ready' ? state.plan : null;
  const title = plan ? `${UNIT_LABELS[plan.unit]} game plan · FootballOS` : 'Shared plan · FootballOS';

  return (
    <main id="main" tabIndex={-1} className="public-main narrow">
      <FocusOnNavigate title={title} />
      {state.kind === 'loading' && (
        <>
          <h1 ref={heading} tabIndex={-1}>Shared plan</h1>
          <p role="status">Loading the plan…</p>
        </>
      )}
      {state.kind === 'error' && (
        <>
          <h1 ref={heading} tabIndex={-1}>Shared plan</h1>
          <p role="alert">{state.message}</p>
          {state.retry && (
            <p className="btn-row">
              <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </button>
            </p>
          )}
        </>
      )}
      {plan && (
        <article>
          <h1 ref={heading} tabIndex={-1}>
            {plan.team.name} {UNIT_LABELS[plan.unit]} game plan, version {plan.version.number}
          </h1>
          <p>
            {plan.game.opponentName ? `Against ${plan.game.opponentName}` : 'Game plan'}
            {plan.game.week !== null ? `, week ${plan.game.week}` : ''}.
            {plan.version.approvedAt ? ` Approved ${formatDate(plan.version.approvedAt)}.` : ''}
          </p>
          <p>This link expires {formatExpiry(plan.expiresAt)}.</p>
          {plan.version.sections.map((section) => (
            <section key={section.key} aria-labelledby={`shared-${section.key}`}>
              <h2 id={`shared-${section.key}`}>{section.title}</h2>
              {section.items.length === 0 ? (
                <p>No items in this section.</p>
              ) : (
                <ul>
                  {[...section.items]
                    .sort((a, b) => a.order - b.order)
                    .map((item) => (
                      <li key={item.id}>{item.text}</li>
                    ))}
                </ul>
              )}
            </section>
          ))}
        </article>
      )}
    </main>
  );
}
