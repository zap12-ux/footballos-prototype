import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAction } from '../../api/hooks';
import { isApiError } from '../../api/api';
import { SaveStatus } from './ui';

/** Plain-words text for a failed delete (HC-06); null means the generic message applies. */
export function deleteErrorText(error: unknown): string | null {
  if (isApiError(error) && error.status === 403) return 'Only the head coach can delete.';
  if (isApiError(error) && error.status === 0) return 'The server could not be reached. Check your connection and try again.';
  return null;
}

/**
 * Two-step destructive control (like Revoke / Confirm revoke): the first press only opens the
 * explanation, the second does the delete. The parent owns what happens after success.
 */
export function DeleteControl({
  label,
  fileName,
  consequence,
  onDelete,
}: {
  label: string;
  fileName: string;
  consequence: ReactNode;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  // Keyboard focus follows the step: into the confirm area (on Cancel, the safe choice) when it opens, back to the
  // Delete button when it is cancelled. After a successful delete the parent moves focus, so only Cancel is handled here.
  useEffect(() => {
    if (confirming) cancel.current?.focus();
    else if (wasConfirming.current) trigger.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);
  const del = useAction(onDelete);
  const offline = del.status === 'error' && isApiError(del.error) && del.error.status === 0;

  if (!confirming) {
    return (
      <button type="button" ref={trigger} onClick={() => { del.reset(); setConfirming(true); }}>
        {label}
      </button>
    );
  }
  return (
    <div className="callout warn" data-testid="delete-confirm">
      <p className="small">
        {consequence} This is recorded in the audit log.
      </p>
      <div className="btn-row">
        <button type="button" className="danger" disabled={del.status === 'saving'} aria-label={offline ? `Try again: delete ${fileName}` : `Confirm delete ${fileName}`} onClick={() => void del.run()}>
          {offline ? 'Try again' : 'Confirm delete'}
        </button>
        <button type="button" ref={cancel} disabled={del.status === 'saving'} onClick={() => { del.reset(); setConfirming(false); }}>
          Cancel
        </button>
        <SaveStatus status={del.status === 'saving' ? 'saving' : 'idle'} />
      </div>
      {del.status === 'error' ? (
        <p className="small" role="alert">
          {deleteErrorText(del.error) ?? <SaveStatus status="error" error={del.error} />}
        </p>
      ) : null}
    </div>
  );
}
