import { useId, useMemo, useState } from 'react';
import { encodeQr } from './encodeQr';

const QUIET_ZONE = 4; // modules of blank border the standard requires for reliable scanning

/** Draws `value` as a QR code in black on white (fixed colors: scanners need that contrast in dark theme too). */
export function QrCode({ value, label, size = 224 }: { value: string; label: string; size?: number }) {
  const modules = useMemo(() => {
    try {
      return encodeQr(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return null;
  const span = modules.length + QUIET_ZONE * 2;
  let path = '';
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
    }),
  );
  return (
    <svg
      viewBox={`0 0 ${span} ${span}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      style={{ maxWidth: '100%', height: 'auto', background: '#fff' }}
    >
      <rect width={span} height={span} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** A "Show QR code" toggle. Renders nothing when the value is too long for the encoder, so the typed key stays the fallback. */
export function QrOption({ value, label }: { value: string; label: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const fits = useMemo(() => {
    try {
      encodeQr(value);
      return true;
    } catch {
      return false;
    }
  }, [value]);
  if (!fits) return null;
  return (
    <div>
      <div className="btn-row">
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide QR code' : 'Show QR code'}
        </button>
      </div>
      <div id={panelId} hidden={!open}>
        {open ? (
          <>
            <QrCode value={value} label={label} />
            <p className="small muted">Scan this with your authenticator app. It is drawn in your browser and never sent anywhere. Anyone who can see it can add the key, so keep your screen private.</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
