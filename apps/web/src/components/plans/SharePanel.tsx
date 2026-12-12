import { useMemo, useRef, useState } from 'react';
import { useAction, useResource } from '../../api/hooks';
import { isApiError } from '../../api/api';
import { createShareApi, type ShareApi } from '../../api/share';
import type { GamePlanVersion, ShareLink } from '../../api/contracts';
import { DataState, SaveStatus, TableScroll, formatDateTime } from '../shell/ui';

const EXPIRY_CHOICES = [24, 48, 72] as const;

function linkStatus(link: ShareLink, now: number): 'active' | 'expired' | 'revoked' {
  if (link.revokedAt) return 'revoked';
  return new Date(link.expiresAt).getTime() <= now ? 'expired' : 'active';
}

function shareErrorText(error: unknown): string | null {
  if (isApiError(error) && error.status === 409 && error.details.reason === 'not_approved') {
    return 'Only an approved plan version can be shared. Approve this version first, then create a link.';
  }
  if (isApiError(error) && error.status === 403) return 'Only the person who created the link or the head coach can revoke it.';
  return null;
}

/**
 * HC-02: a head coach or coordinator shares an approved version by link. The raw URL is shown
 * once, right after creation, and lives only in this component's state.
 */
export function SharePanel({ version, timeZone, nameOf, shareApi }: { version: GamePlanVersion; timeZone?: string; nameOf?: (userId: string) => string | null; shareApi?: ShareApi }) {
  const api = useMemo(() => shareApi ?? createShareApi({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '' }), [shareApi]);
  const links = useResource(() => api.list(version.id), [api, version.id]);
  const [hours, setHours] = useState<number>(72);
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<{ url: string } | null>(null);
  const [message, setMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const tableHeadingRef = useRef<HTMLHeadingElement>(null);
  const selectId = `share-${version.id}-hours`;

  const create = useAction(async () => {
    const recipient = label.trim();
    const r = await api.create(version.id, hours, recipient || undefined);
    setCreated({ url: r.url });
    setLabel('');
    setCopied(false);
    setMessage('Link created. It is shown once below; copy it now.');
    links.reload();
    setTimeout(() => urlRef.current?.focus(), 0);
  });
  const revoke = useAction(async (link: ShareLink) => {
    await api.revoke(link.id);
    setConfirming(null);
    setMessage('Link revoked. It no longer opens the plan.');
    links.reload();
    tableHeadingRef.current?.focus();
  });

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.url);
      setCopied(true);
      setMessage('Link copied.');
    } catch {
      urlRef.current?.select();
      setMessage('Copy was blocked. The link is selected; press Ctrl+C or Cmd+C.');
    }
  };

  const now = Date.now();

  return (
    <section className="card share-panel" aria-labelledby={`${selectId}-h`} data-testid="share-panel">
      <h2 id={`${selectId}-h`}>Share this approved plan</h2>
      <p className="small">Anyone with the link can read this approved version without signing in, until it expires or you revoke it. They cannot edit it or see other plans.</p>
      <form
        className="btn-row"
        onSubmit={(e) => {
          e.preventDefault();
          void create.run();
        }}
      >
        <label htmlFor={`${selectId}-label`} className="small">
          Who is this for?
        </label>
        <input id={`${selectId}-label`} type="text" maxLength={80} placeholder="e.g. Varsity OC" value={label} onChange={(e) => setLabel(e.target.value)} />
        <label htmlFor={selectId} className="small">
          Link expires after
        </label>
        <select id={selectId} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
          {EXPIRY_CHOICES.map((h) => (
            <option key={h} value={h}>
              {h} hours
            </option>
          ))}
        </select>
        <button type="submit" disabled={create.status === 'saving'}>
          Create link
        </button>
        <SaveStatus status={create.status === 'saving' ? 'saving' : 'idle'} />
      </form>
      {create.status === 'error' ? (
        <p className="callout warn small" role="alert">
          {shareErrorText(create.error) ?? <SaveStatus status="error" error={create.error} />}
        </p>
      ) : null}
      {created ? (
        <div className="share-once" data-testid="share-once">
          <label htmlFor={`${selectId}-url`} className="small">
            Share link
          </label>
          <div className="btn-row">
            <input id={`${selectId}-url`} ref={urlRef} type="text" readOnly value={created.url} onFocus={(e) => e.currentTarget.select()} />
            <button type="button" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="small muted">This link is shown once. Copy it now.</p>
        </div>
      ) : null}
      <p className="small" role="status" data-testid="share-status">
        {message}
      </p>

      <h3 tabIndex={-1} ref={tableHeadingRef}>
        Links for this version
      </h3>
      {revoke.status === 'error' ? (
        <p className="callout warn small" role="alert">
          {shareErrorText(revoke.error) ?? <SaveStatus status="error" error={revoke.error} />}
        </p>
      ) : null}
      <DataState state={links} label="share links">
        {(items) =>
          items.length === 0 ? (
            <p className="small muted">No links yet.</p>
          ) : (
            <TableScroll label="Links for this version">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Recipient</th>
                    <th scope="col">Created</th>
                    <th scope="col">Expires</th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((link) => {
                    const st = linkStatus(link, now);
                    const who = nameOf?.(link.createdBy) ?? null;
                    return (
                      <tr key={link.id}>
                        <td>{link.label ?? <span className="muted">No label</span>}</td>
                        <td>{who ? `Created by ${who}` : 'Created'}</td>
                        <td>{formatDateTime(link.expiresAt, timeZone)}</td>
                        <td>{st === 'active' ? 'Active' : st === 'expired' ? 'Expired' : `Revoked ${formatDateTime(link.revokedAt, timeZone)}`}</td>
                        <td>
                          {st === 'active' ? (
                            confirming === link.id ? (
                              <span className="btn-row">
                                <span className="small">{link.label ? `Revoke the link for ${link.label}?` : 'Revoke this link?'}</span>
                                <button type="button" className="danger" disabled={revoke.status === 'saving'} onClick={() => void revoke.run(link)}>
                                  Confirm revoke
                                </button>
                                <button type="button" onClick={() => setConfirming(null)}>
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button type="button" onClick={() => { revoke.reset(); setConfirming(link.id); }}>
                                Revoke
                              </button>
                            )
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableScroll>
          )
        }
      </DataState>
    </section>
  );
}
