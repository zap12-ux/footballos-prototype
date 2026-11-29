import { useState } from 'react';
import type { Api } from '../../api/api';
import { UNIT_LABELS, type PlaybookDocument, type PlaybookVersion, type ProcessingJob } from '../../api/contracts';
import { isJobActive } from '../../film/jobPolling';
import { JobProgress } from '../film/JobList';
import { StatusBadge, formatDate } from '../shell/ui';
import { DeleteControl } from '../shell/DeleteControl';

const BASIS_TEXT = {
  text: 'from the text on each page (text layer or OCR)',
  model: 'by a vision model reading the page images',
  none: 'from nothing readable',
} as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The server stores a failure as "Extraction failed: code: reason"; the coach needs only the reason. */
export function failureReason(note: string | undefined): string {
  const reason = (note ?? '').replace(/^Extraction failed[.:]?\s*/i, '').replace(/^[a-z]+(?:_[a-z]+)+:\s*/, '').trim();
  return reason || 'No reason was recorded.';
}

/** The server drops every proposal when the team has no season (the page now asks for a season before upload). */
const droppedForNoSeason = (doc: PlaybookDocument) => !!doc.extraction?.warnings.some((w) => /No season exists/i.test(w));

/** The newest extraction job for a document (jobs are matched by the document's asset). */
export function extractionJobFor(doc: PlaybookDocument, jobs: ProcessingJob[]): ProcessingJob | null {
  const mine = jobs.filter((j) => j.kind === 'extract_document' && j.assetId === doc.assetId);
  return mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

function ExtractionDetails({ doc }: { doc: PlaybookDocument }) {
  const x = doc.extraction;
  if (!x) return null;
  return (
    <>
      {x.warnings.length ? (
        <ul className="doc-warnings small">
          {x.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : null}
      {x.pagesWithoutText > 0 ? (
        <p className="small muted">
          {plural(x.pagesWithoutText, 'page')} had no readable text (for example a scanned picture of a page), so nothing was proposed from {x.pagesWithoutText === 1 ? 'it' : 'them'}.
        </p>
      ) : null}
    </>
  );
}

function DocumentStatus({
  doc,
  job,
  draftVersion,
  shownVersionId,
  onShowVersion,
}: {
  doc: PlaybookDocument;
  job: ProcessingJob | null;
  draftVersion: PlaybookVersion | null;
  shownVersionId?: string | null;
  onShowVersion: (versionId: string) => void;
}) {
  const x = doc.extraction;
  if (doc.status === 'uploaded') {
    return (
      <p className="small muted">
        Waiting for the file to arrive. If the upload was interrupted, choose the file again above; an unfinished upload is removed by the server after 24 hours.
      </p>
    );
  }
  if (doc.status === 'extracting') {
    if (job?.status === 'canceled') {
      return (
        <p className="small muted" role="status">
          Extraction was canceled before it finished. Retry it below, or upload the file again.
        </p>
      );
    }
    return (
      <p className="small muted" role="status">
        Extraction running; concepts will appear as proposals.
      </p>
    );
  }
  if (doc.status === 'failed') {
    return (
      <div className="callout warn" role="alert">
        <p>
          <strong>Extraction failed.</strong> {job?.error && job.error.message.trim() === failureReason(x?.note) ? '' : failureReason(x?.note)}
        </p>
        <p className="small">
          {job?.error?.retryable === false
            ? 'This file cannot be read as it is. Upload a corrected copy.'
            : 'Use Retry below if you think the file is fine, or upload a corrected copy.'}
        </p>
        {x?.warnings.length ? (
          <ul className="doc-warnings small">
            {x.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  if (doc.status === 'review') {
    return (
      <>
        <p className="small">
          {plural(x?.conceptsProposed ?? 0, 'concept')} proposed{x ? ` ${BASIS_TEXT[x.basis]}` : ''}; nothing is approved until a coach decides.
          {x && x.termsProposed > 0
            ? draftVersion && shownVersionId === draftVersion.id
              ? ` ${plural(x.termsProposed, 'term')} found; review them under Terms below.`
              : ` ${plural(x.termsProposed, 'term')} found; open the draft version to review them under Terms.`
            : ''} Diagrams are not read; only text.
          {draftVersion ? (
            <>
              {' '}
              <button type="button" className="link small" onClick={() => onShowVersion(draftVersion.id)}>
                Show proposed concepts in {draftVersion.label}
              </button>
            </>
          ) : null}
        </p>
        {droppedForNoSeason(doc) ? (
          <div className="callout warn" role="alert">
            <p>
              <strong>No proposals were saved.</strong> The team had no season when this file was read, so there was nowhere to keep them. Add a season on the Schedule page; this document then has to be removed by a head coach and uploaded again.
            </p>
          </div>
        ) : null}
        <ExtractionDetails doc={doc} />
      </>
    );
  }
  // extracted: pages were read and nothing was proposed.
  return (
    <>
      <p className="small">Pages were read, but no concepts were proposed from them.</p>
      <ExtractionDetails doc={doc} />
    </>
  );
}

const RE_EXTRACT_STATUSES: PlaybookDocument['status'][] = ['review', 'extracted', 'failed'];

function ReExtractControl({ doc, onReExtract }: { doc: PlaybookDocument; onReExtract: (doc: PlaybookDocument) => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const descId = `re-extract-desc-${doc.id}`;
  const run = async () => {
    setSaving(true);
    setError('');
    try {
      await onReExtract(doc);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Extraction could not be started.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="doc-re-extract">
      <button type="button" className="btn small" disabled={saving} aria-describedby={descId} onClick={() => void run()}>
        Run extraction again
      </button>
      <p id={descId} className="small muted">
        Replaces proposals nobody has decided yet. Approved and rejected items stay.
      </p>
      {error ? (
        <p className="small field-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The unit's documents with the status each one is in, why, and (while extraction is queued,
 * running or has failed) the job behind it. `api` is passed only when the viewer may cancel or
 * retry jobs; without it the job is shown read-only.
 */
export function DocumentList({
  documents,
  jobs,
  polling,
  jobsError,
  onReloadJobs,
  api,
  draftVersion,
  shownVersionId,
  onShowVersion,
  onDeleteDocument,
  onReExtract,
}: {
  documents: PlaybookDocument[];
  jobs: ProcessingJob[];
  polling: boolean;
  jobsError: unknown;
  onReloadJobs: () => void;
  api?: Api;
  draftVersion: PlaybookVersion | null;
  /** The playbook version whose concepts and terms are on screen. */
  shownVersionId?: string | null;
  onShowVersion: (versionId: string) => void;
  /** Passed only for the head coach; deletes the document and its file (HC-06). */
  onDeleteDocument?: (doc: PlaybookDocument) => Promise<void>;
  /** Passed only for people who may decide concepts; queues extraction again. Rejects with a plain-words Error. */
  onReExtract?: (doc: PlaybookDocument) => Promise<void>;
}) {
  return (
    <>
      <ul className="doc-list">
        {documents.map((doc) => {
          const job = extractionJobFor(doc, jobs);
          const showJob = !!job && job.status !== 'succeeded' && (isJobActive(job) || doc.status === 'failed' || doc.status === 'extracting');
          return (
            <li key={doc.id} className="doc-item" data-testid={`document-${doc.id}`}>
              <div className="doc-head">
                <strong>{doc.title}</strong>
                <StatusBadge value={doc.status} />
              </div>
              <p className="small muted">
                {UNIT_LABELS[doc.unit]} · {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'} · uploaded {formatDate(doc.createdAt)}
                {doc.status === 'review' && draftVersion ? ` · version: ${draftVersion.label} (draft)` : ''}
              </p>
              <DocumentStatus doc={doc} job={job} draftVersion={draftVersion} shownVersionId={shownVersionId} onShowVersion={onShowVersion} />
              {onReExtract && RE_EXTRACT_STATUSES.includes(doc.status) ? <ReExtractControl doc={doc} onReExtract={onReExtract} /> : null}
              {onDeleteDocument ? (
                <DeleteControl
                  label="Delete"
                  fileName={doc.title}
                  consequence="This deletes the document's file and its page images and removes it from this list. Concepts already proposed or approved from it stay in the playbook with their source reference, but its pages can no longer be opened. This cannot be undone."
                  onDelete={() => onDeleteDocument(doc)}
                />
              ) : null}
              {showJob && job ? <JobProgress job={job} api={job.error?.retryable === false ? undefined : api} onChanged={onReloadJobs} /> : null}
            </li>
          );
        })}
      </ul>
      {jobsError ? (
        <p className="small field-error" role="alert">
          Could not refresh extraction progress.{' '}
          <button type="button" className="link small" onClick={onReloadJobs}>
            Try again
          </button>
        </p>
      ) : null}
      {polling && jobs.some((j) => j.kind === 'extract_document' && isJobActive(j)) ? (
        <p className="small muted" data-testid="document-polling">
          Refreshing every 3 seconds while extraction is running.
        </p>
      ) : null}
    </>
  );
}
