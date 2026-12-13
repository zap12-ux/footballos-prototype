/** The v2 route motif: one route per screen. State carries meaning with colour AND a label elsewhere. */
export type RouteState = 'direction' | 'pending' | 'working' | 'done' | 'broken';

export function RouteLine({ state = 'direction', label }: { state?: RouteState; label?: string }) {
  const broken = state === 'broken';
  return (
    <svg className={`route ${state === 'direction' ? '' : state}`} viewBox="0 0 420 40" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} focusable="false">
      <path className="r-lead" d="M4 30H110" />
      <path className="r-line" d={broken ? 'M110 30H190L220 12L250 34L290 12' : 'M110 30H190L230 8H396'} />
      {broken ? null : <path className="r-head" d="M396 1L412 8L396 15Z" />}
    </svg>
  );
}

/** Logo lockup: the wordmark with the route underneath. "OS" is bold and high-contrast. */
export function Wordmark({ to }: { to?: string }) {
  const body = (
    <>
      <span className="wm-text">
        Football<b>OS</b>
      </span>
      <svg className="wm-route" viewBox="0 0 120 12" aria-hidden="true" focusable="false">
        <path d="M1 9H44L58 3H112" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M110 0L119 3L110 6Z" fill="var(--gold)" />
      </svg>
    </>
  );
  return <span className="wordmark">{to ? <a href={to}>{body}</a> : body}</span>;
}
