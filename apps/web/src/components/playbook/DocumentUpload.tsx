import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/api';
import { describeError, useApi } from '../../api/hooks';
import { UNIT_LABELS, type PlaybookDocument, type Unit } from '../../api/contracts';
import type { Api } from '../../api/api';
import type { UploadHandle, UploadOutcome, UploadProgress } from '../../film/uploadClient';
import type { DocumentUploadClient } from '../../playbook/documentUploadClient';
import { StatusBadge, formatBytes, humanize } from '../shell/ui';

/** What the file picker offers. The server decides what it accepts and says so when it refuses. */
export const DOCUMENT_ACCEPT = '.pdf,.txt,.md';
const UNITS: Unit[] = ['offense', 'defense', 'special_teams'];

/** A coach-readable reason for a refused or failed upload; the server's own wording where it is already plain. */
export function describeUploadError(error: unknown): string {
  if (error instanceof ApiError) {
    const max = error.details.maxUploadBytes;
    if (error.code === 'payload_too_large' && typeof max === 'number') return `That file is larger than the ${formatBytes(max)} the server accepts for playbook documents.`;
    const allowed = error.details.allowedDocumentTypes;
    if (error.code === 'validation_error' && Array.isArray(allowed) && allowed.length) {
      return `That file type is not accepted. This server takes ${allowed.map((t) => String(t).toUpperCase()).join(', ')} documents.`;
    }
  }
  return describeError(error);
}

async function findDocumentByAsset(api: Api, teamId: string, assetId: string): Promise<PlaybookDocument | null> {
  try {
    const lists = await Promise.all(UNITS.map((u) => api.playbook.documents(teamId, u)));
    return lists.flat().find((d) => d.assetId === assetId) ?? null;
  } catch {
    return null;
  }
}

const isRunning = (progress: UploadProgress | null) =>
  !!progress && (progress.phase === 'hashing' || progress.phase === 'creating' || progress.phase === 'uploading' || progress.phase === 'completing');

function UploadStatus({
  progress,
  outcome,
  existing,
  submitted,
  currentUnit,
  onCancel,
  onShowUnit,
}: {
  progress: UploadProgress;
  outcome: UploadOutcome | null;
  existing: PlaybookDocument | null | undefined;
  submitted: { fileName: string; unit: Unit } | null;
  currentUnit: Unit;
  onCancel: () => void;
  onShowUnit: (unit: Unit) => void;
}) {
  const pct = progress.totalBytes > 0 ? Math.round((progress.sentBytes / progress.totalBytes) * 100) : null;
  const running = isRunning(progress);
  const failed = progress.phase === 'error';
  const note = failed && outcome?.kind === 'error' ? describeUploadError(outcome.error) : progress.note;
  return (
    <div className="upload-status card tight" role={failed ? 'alert' : undefined} data-testid="document-upload-status">
      <p>
        <strong>
          {progress.phase === 'hashing' && 'Fingerprinting the file…'}
          {progress.phase === 'creating' && 'Creating the upload…'}
          {progress.phase === 'uploading' && `Uploading: ${formatBytes(progress.sentBytes)} of ${formatBytes(progress.totalBytes)}${pct !== null ? ` (${pct}%)` : ''}`}
          {progress.phase === 'completing' && 'Finishing…'}
          {progress.phase === 'done' && `Upload complete${submitted ? `: ${submitted.fileName}` : ''}.`}
          {progress.phase === 'duplicate' && (existing ? `This exact file was already uploaded as ${existing.title}.` : 'This exact file was already uploaded.')}
          {progress.phase === 'canceled' && 'Upload canceled.'}
          {progress.phase === 'error' && 'Upload failed.'}
        </strong>
      </p>
      {progress.phase === 'uploading' ? <progress value={progress.sentBytes} max={progress.totalBytes} aria-label="Upload progress" /> : null}
      {progress.phase === 'done' ? (
        <p className="small">
          Extraction has started: pages are read and concepts are proposed for approval. The Documents list below updates by itself.
          {submitted && submitted.unit !== currentUnit ? (
            <>
              {' '}
              It was added to {UNIT_LABELS[submitted.unit]}.{' '}
              <button type="button" className="link small" onClick={() => onShowUnit(submitted.unit)}>
                Show {UNIT_LABELS[submitted.unit]} documents
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {progress.phase === 'duplicate' ? (
        <p className="small">
          {existing === undefined
            ? 'Looking for the existing copy…'
            : existing
              ? `It is in ${UNIT_LABELS[existing.unit]}; nothing was added.`
              : 'It is already stored for your team (in another list or as film); nothing was added.'}{' '}
          {existing ? <StatusBadge value={existing.status} /> : null}
        </p>
      ) : null}
      {note && progress.phase !== 'duplicate' && progress.phase !== 'done' ? <p className={`small ${failed ? 'field-error' : 'muted'}`}>{note}</p> : null}
      {running ? (
        <div className="btn-row">
          <button type="button" onClick={onCancel}>
            Cancel upload
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Add a playbook document: file, unit (defaults to the current tab), optional title. The
 * upload runs through `client`; on success the caller refreshes its lists and starts polling.
 */
export function DocumentUpload({
  teamId,
  unit,
  client,
  onFinished,
  onShowUnit,
}: {
  teamId: string;
  unit: Unit;
  client: DocumentUploadClient;
  onFinished: () => void;
  onShowUnit: (unit: Unit) => void;
}) {
  const api = useApi();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [chosenUnit, setChosenUnit] = useState<Unit | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [outcome, setOutcome] = useState<UploadOutcome | null>(null);
  const [existing, setExisting] = useState<PlaybookDocument | null | undefined>(undefined);
  const [submitted, setSubmitted] = useState<{ fileName: string; unit: Unit } | null>(null);
  const handle = useRef<UploadHandle | null>(null);
  // Counts submits so a slow duplicate lookup from an earlier attempt cannot write into a newer one.
  const attempt = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadUnit = chosenUnit ?? unit;
  const running = isRunning(progress);
  const failed = progress?.phase === 'error';

  useEffect(() => client.onProgress(setProgress), [client]);
  // Following the tab is the default; a unit picked by hand holds until the tab changes.
  useEffect(() => setChosenUnit(null), [unit]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (running) return;
    setFormError(null);
    if (!file) {
      setFormError('Choose a PDF, TXT or MD file first.');
      return;
    }
    if (file.size === 0) {
      setFormError('That file is empty. Choose a file that has content.');
      return;
    }
    setOutcome(null);
    const mine = ++attempt.current;
    setExisting(undefined);
    setSubmitted(null);
    const startedUnit = uploadUnit;
    const fileName = file.name;
    handle.current = client.start({ teamId, file, unit: startedUnit, title: title.trim() || undefined });
    const result = await handle.current.result;
    handle.current = null;
    setOutcome(result);
    if (result.kind === 'completed') {
      setSubmitted({ fileName, unit: startedUnit });
      setFile(null);
      setTitle('');
      if (fileInput.current) fileInput.current.value = '';
      onFinished();
    } else if (result.kind === 'duplicate') {
      // Never leave "Looking for the existing copy…" up: a slow or failed lookup falls back to the generic message.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 4000);
      });
      const found = await Promise.race([findDocumentByAsset(api, teamId, result.existingAssetId), timeout]).catch(() => null);
      clearTimeout(timer);
      if (attempt.current === mine) setExisting(found);
    }
  }

  const statusProps = progress ? { progress, outcome, existing, submitted, currentUnit: unit, onCancel: () => handle.current?.cancel(), onShowUnit } : null;

  return (
    <form className="card tight" onSubmit={(e) => void submit(e)} aria-labelledby={`${id}-h`} data-testid="document-upload">
      <h2 id={`${id}-h`}>Add a playbook document</h2>
      <p className="small muted" id={`${id}-hint`}>
        PDF, plain text (.txt) or Markdown (.md). The file is sent in resumable chunks, then its pages are read and concepts are proposed for a coach to approve. The server checks the file type and size and says so if it refuses the file.
      </p>
      <div className="field-grid">
        <label htmlFor={`${id}-file`} className="span-2">
          Playbook document (PDF, TXT or MD)
          <input
            ref={fileInput}
            id={`${id}-file`}
            type="file"
            accept={DOCUMENT_ACCEPT}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            aria-describedby={formError ? `${id}-hint ${id}-err` : `${id}-hint`}
            disabled={running}
          />
        </label>
        <label htmlFor={`${id}-unit`}>
          Unit
          <select id={`${id}-unit`} value={uploadUnit} onChange={(e) => setChosenUnit(e.target.value as Unit)} disabled={running}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {UNIT_LABELS[u]}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}-title`}>
          Title (optional)
          <input id={`${id}-title`} type="text" placeholder="Defaults to the file name" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={running} />
        </label>
      </div>
      {formError ? (
        <p className="field-error" id={`${id}-err`} role="alert">
          {formError}
        </p>
      ) : null}
      <div className="btn-row">
        {/* aria-disabled, not disabled: pressing Start must not throw the keyboard or switch-control focus away. */}
        <button type="submit" className="primary" aria-disabled={running || undefined}>
          {running ? 'Uploading…' : 'Start upload'}
        </button>
      </div>
      {/* The live region is always mounted so progress and the result are announced; a failure is its own alert. */}
      <div role="status" aria-live="polite">
        {statusProps && !failed ? <UploadStatus {...statusProps} /> : null}
      </div>
      {statusProps && failed ? <UploadStatus {...statusProps} /> : null}
    </form>
  );
}

/** Roles that cannot upload (CONTRACTS §3): they read the playbook and see why the control is missing. */
export function UploadNotAllowed({ role }: { role: string | null }) {
  const id = useId();
  return (
    <section className="card tight" aria-labelledby={`${id}-h`} data-testid="document-upload-denied">
      <h2 id={`${id}-h`}>Add a playbook document</h2>
      <p className="small muted">
        {role ? `Your role (${humanize(role)}) can read the playbook but not upload to it.` : 'Your account is not a member of this team, so it cannot upload to its playbook.'} Head coaches, coordinators, position coaches and analysts can add documents; ask one of them to upload the file.
      </p>
    </section>
  );
}
