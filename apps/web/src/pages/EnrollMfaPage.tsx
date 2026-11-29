import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { FocusOnNavigate } from '../app/FocusOnNavigate';
import { useAuth } from '../auth/AuthContext';
import { setupApi } from '../api/setup';
import { QrOption } from '../components/qr/QrCode';

/** Copies `text` where the browser allows it. `navigator.clipboard` is missing on plain-HTTP origins, so the button hides there. */
function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => setState('copied'),
            () => setState('failed'),
          );
        }}
      >
        {label}
      </button>
      <span className="small muted" role="status">
        {state === 'copied' ? 'Copied.' : state === 'failed' ? 'Could not copy; select the text instead.' : ''}
      </span>
    </>
  );
}

/** First sign-in for a role that requires a second factor: start enrolment, confirm one code, keep the recovery codes. */
export function EnrollMfaPage() {
  const { state, refresh } = useAuth();
  const navigate = useNavigate();
  const id = useId();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needed = state.status === 'authenticated' && state.me.mfaEnrollmentRequired;
  // Each setup call replaces the pending secret on the server, so ask for one key per attempt. A ref
  // (unlike a cancel flag) survives StrictMode's second effect run, so only one request is ever sent.
  const requestedAttempt = useRef<number | null>(null);
  const recoveryHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!needed || setup || requestedAttempt.current === attempt) return;
    requestedAttempt.current = attempt;
    setupApi.mfaSetup().then(setSetup).catch((e: Error) => setError(e.message));
  }, [needed, setup, attempt]);

  // The form unmounts when the codes appear; move focus to the new heading so the change is announced.
  useEffect(() => {
    if (recovery) recoveryHeading.current?.focus();
  }, [recovery]);

  // The codes live only in this page's memory: warn before a reload or close throws them away.
  useEffect(() => {
    if (!recovery || saved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recovery, saved]);

  if (state.status === 'loading') return <div className="screen-center" role="status"><span className="spinner" aria-hidden="true" /> Checking your session…</div>;
  if (state.status === 'anonymous') return <Navigate to="/sign-in?next=%2Fenroll-mfa" replace />;
  if (!needed && !recovery) return <Navigate to="/app" replace />;

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const done = await setupApi.mfaVerify(code.trim());
      setRecovery(done.recoveryCodes ?? []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function retrySetup() {
    setError(null);
    setAttempt((a) => a + 1);
  }

  async function finish() {
    await refresh();
    navigate('/app', { replace: true });
  }

  return (
    <main id="main" tabIndex={-1} className="public-main narrow">
      <FocusOnNavigate title="Set up your authenticator" />
      <div className="card sign-in">
        {recovery ? (
          <>
            <h1 ref={recoveryHeading} tabIndex={-1}>Save your recovery codes</h1>
            <p className="muted">Each code works once if you lose your authenticator. They are shown only now: do not refresh or close this page until you have stored them.</p>
            <ul className="mono" aria-label="Recovery codes">{recovery.map((c) => <li key={c}>{c}</li>)}</ul>
            <div className="btn-row">
              <CopyButton text={recovery.join('\n')} label="Copy all codes" />
              <button type="button" onClick={() => window.print()}>Print</button>
            </div>
            <label className="checkbox">
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have stored these codes somewhere safe
            </label>
            <div className="btn-row"><button type="button" className="primary" disabled={!saved} onClick={() => void finish()}>Continue to the workspace</button></div>
          </>
        ) : (
          <form onSubmit={verify} aria-labelledby={`${id}-h`}>
            <h1 id={`${id}-h`}>Set up your authenticator</h1>
            <p className="muted">Your role requires a second sign-in step. Add this key to an authenticator app on your phone (for example Google Authenticator, Microsoft Authenticator or 1Password), then enter the six-digit code it shows.</p>
            {setup ? (
              <div role="group" aria-labelledby={`${id}-key`}>
                <p className="small" id={`${id}-key`}>Setup key (type it into your app, or open the link on the device that has it):</p>
                <p className="mono"><code>{setup.secret}</code></p>
                <div className="btn-row"><CopyButton text={setup.secret} label="Copy key" /></div>
                <QrOption value={setup.otpauthUrl} label="QR code for your authenticator app. It holds the same setup key as the text above." />
                <p className="small"><a href={setup.otpauthUrl}>Open in an authenticator app</a></p>
              </div>
            ) : error ? null : <p className="muted" role="status">Preparing your key…</p>}
            <label htmlFor={`${id}-code`}>Six-digit code</label>
            <input id={`${id}-code`} type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
            {error ? <p className="field-error" role="alert">{error}</p> : null}
            <div className="btn-row">
              <button type="submit" className="primary" disabled={busy || !setup || code.trim().length < 6}>Confirm</button>
              {!setup && error ? <button type="button" onClick={retrySetup}>Try again</button> : null}
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
