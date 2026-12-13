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

/** Pentagon mark with the route underneath (the v2 logo lockup). */
export function Wordmark({ to }: { to?: string }) {
  const body = (
    <>
      <svg className="mark" width="24" height="26" viewBox="0 0 24 26" aria-hidden="true" focusable="false">
        <path d="M12 1.5L22 8.6L18.2 20.5H5.8L2 8.6Z" fill="none" stroke="var(--gold)" strokeWidth="2" strokeLinejoin="round" />
        <path d="M2 24H12L15 21.5H23" fill="none" stroke="var(--gold)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="wm-text">
        Football<span>OS</span>
      </span>
    </>
  );
  return <span className="wordmark">{to ? <a href={to}>{body}</a> : body}</span>;
}
