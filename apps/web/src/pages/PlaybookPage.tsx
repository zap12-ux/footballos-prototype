import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { describeError, useApi, useAction, useResource, type ResourceState } from '../api/hooks';
import { UNIT_LABELS, type Concept, type PlaybookDocument, type PlaybookVersion, type Unit } from '../api/contracts';
import { useMe } from '../auth/AuthContext';
import { TermsReview } from '../components/playbook/TermsReview';
import { DocumentList } from '../components/playbook/DocumentList';
import { documentsApi } from '../api/documents';
import { ApiError } from '../api/api';
import { DocumentUpload, UploadNotAllowed } from '../components/playbook/DocumentUpload';
import { DataState, EmptyState, PageHeader, SaveStatus, StatusBadge, formatDate, humanize } from '../components/shell/ui';
import { useJobPolling } from '../film/jobPolling';
import { createDocumentUploadClient } from '../playbook/documentUploadClient';
import { useWorkspace } from '../workspace/WorkspaceContext';

interface PlaybookData {
  documents: PlaybookDocument[];
  versions: PlaybookVersion[];
}

function ConceptRow({ concept, canDecide, onDecided, documentTitles }: { concept: Concept; canDecide: boolean; onDecided: () => void; documentTitles: Map<string, string> }) {
  const api = useApi();
  const decide = useAction(async (status: 'approved' | 'rejected') => {
    const next = await api.playbook.decideConcept(concept.id, { status, expectedVersion: concept.version });
    onDecided();
    return next;
  });
  return (
    <li className={`concept status-${concept.status}`}>
      <div className="concept-head">
        <h3>
          {concept.name} <span className="tag">{humanize(concept.kind)}</span> <StatusBadge value={concept.status} />
          {concept.installed ? <span className="tag gold">installed</span> : null}
        </h3>
      </div>
      <p>{concept.description}</p>
      {concept.sources.length ? (
        <p className="small muted">
          Source: {concept.sources.map((s) => `${documentTitles.get(s.documentId) ? `${documentTitles.get(s.documentId)}, ` : ''}page ${s.pageNumber}${s.excerpt ? ` — “${s.excerpt}”` : ''}`).join('; ')}. Extracted text is unreviewed until a coach approves it.
        </p>
      ) : null}
      {concept.note ? <p className="small muted">{concept.note}</p> : null}
      {concept.status === 'proposed' && canDecide ? (
        <div className="btn-row">
          <button type="button" className="accept" disabled={decide.status === 'saving'} onClick={() => void decide.run('approved')}>
            Approve
          </button>
          <button type="button" className="danger" disabled={decide.status === 'saving'} onClick={() => void decide.run('rejected')}>
            Reject
          </button>
          <SaveStatus status={decide.status} error={decide.error} />
        </div>
      ) : null}
    </li>
  );
}

export function PlaybookPage() {
  const api = useApi();
  const ws = useWorkspace();
  const me = useMe();
  const units: Unit[] = ['offense', 'defense', 'special_teams'];
  const teamId = ws.team?.id ?? null;

  const data = useResource<PlaybookData | null>(async () => {
    if (!teamId) return null;
    const [documents, versions] = await Promise.all([api.playbook.documents(teamId, ws.unit), api.playbook.versions(teamId, ws.unit)]);
    return { documents, versions };
  }, [api, teamId, ws.unit]);

  // While extraction runs the lists refresh in place: no spinner, and the coach keeps the version they chose.
  const [live, setLive] = useState<PlaybookData | null>(null);
  const [refreshError, setRefreshError] = useState<unknown>(null);
  useEffect(() => {
    setLive(data.data);
    setRefreshError(null);
  }, [data.data]);
  const view: ResourceState<PlaybookData | null> & { reload: () => void } = data.status === 'ready' && live ? { status: 'ready', data: live, error: null, reload: data.reload } : data;
  const documents = view.data?.documents ?? [];
  const versions = view.data?.versions ?? [];
  const draftVersion = versions.find((v) => v.status === 'draft') ?? null;

  const [versionId, setVersionId] = useState<string | null>(null);
  const defaultVersion = draftVersion?.id ?? versions.find((v) => v.status === 'approved')?.id ?? null;
  useEffect(() => {
    setVersionId(defaultVersion);
  }, [defaultVersion, ws.unit]);

  const concepts = useResource(async () => (versionId ? api.playbook.concepts(versionId) : []), [api, versionId]);
  const membership = me.memberships.find((m) => m.teamId === teamId);
  const canDecide = !!membership && (membership.role === 'head_coach' || (membership.role === 'coordinator' && membership.units.includes(ws.unit)));
  const canUpload = !!membership && membership.role !== 'viewer';
  const isHead = membership?.role === 'head_coach';
  const [deleteNotice, setDeleteNotice] = useState('');
  const [reExtractNotice, setReExtractNotice] = useState('');
  // Proposals are stored against a season's playbook version; with no season the server keeps none and the same file cannot be uploaded again.
  const needsSeason = ws.seasons.length === 0;

  const latest = useRef({ teamId, unit: ws.unit, live, reloadConcepts: concepts.reload });
  latest.current = { teamId, unit: ws.unit, live, reloadConcepts: concepts.reload };
  // Refreshes overlap (finished upload, job changes, Try again). Only the newest request may write, so an older
  // response that arrives last cannot put older data back, and a result for another team or unit is dropped.
  const refreshSeq = useRef(0);
  const refresh = useCallback(async () => {
    if (!teamId) return;
    const unit = ws.unit;
    const seq = ++refreshSeq.current;
    const stale = () => seq !== refreshSeq.current || latest.current.unit !== unit || latest.current.teamId !== teamId;
    try {
      const [nextDocuments, nextVersions] = await Promise.all([api.playbook.documents(teamId, unit), api.playbook.versions(teamId, unit)]);
      if (stale()) return;
      const proposalsOf = (d: PlaybookData | null) =>
        JSON.stringify([d?.documents.filter((x) => x.extraction).map((x) => [x.id, x.extraction?.conceptsProposed]), d?.versions.map((v) => [v.id, v.status])]);
      const next = { documents: nextDocuments, versions: nextVersions };
      const changed = proposalsOf(latest.current.live) !== proposalsOf(next);
      setLive(next);
      setRefreshError(null);
      if (changed) latest.current.reloadConcepts();
    } catch (error) {
      if (!stale()) setRefreshError(error);
    }
  }, [api, teamId, ws.unit]);

  // Extraction is a job (`extract_document`): poll it like film processing, and re-read the lists
  // whenever one of its statuses changes so the document moves from "extracting" by itself.
  const jobs = useJobPolling(api, teamId, null);
  const documentJobSignature = jobs.jobs
    .filter((j) => j.kind === 'extract_document')
    .map((j) => `${j.id}:${j.status}`)
    .sort()
    .join(',');
  const seenSignature = useRef<string | null>(null);
  useEffect(() => {
    if (jobs.status !== 'ready') return;
    if (seenSignature.current !== null && seenSignature.current !== documentJobSignature) void refresh();
    seenSignature.current = documentJobSignature;
  }, [jobs.status, documentJobSignature, refresh]);

  // "Show proposed concepts" usually selects the version that is already shown, so it also has to take the coach there.
  const conceptsHeading = useRef<HTMLHeadingElement>(null);
  const [showConcepts, setShowConcepts] = useState(0);
  useEffect(() => {
    if (!showConcepts) return;
    conceptsHeading.current?.focus();
    conceptsHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [showConcepts]);
  const showVersion = (id: string) => {
    setVersionId(id);
    setShowConcepts((n) => n + 1);
  };

  // "Show <unit> documents" removes the focused link when the tab switches; land on the Documents heading once it is back.
  const docsHeading = useRef<HTMLHeadingElement>(null);
  // The tab switch reloads the lists, so wait for the loading phase to start and end before moving focus.
  const focusDocs = useRef<'idle' | 'waiting' | 'loading'>('idle');
  useEffect(() => {
    if (focusDocs.current === 'waiting' && view.status !== 'ready') focusDocs.current = 'loading';
    else if (focusDocs.current === 'loading' && view.status === 'ready' && docsHeading.current) {
      focusDocs.current = 'idle';
      docsHeading.current.focus();
    }
  });
  const showUnit = (unit: Unit) => {
    focusDocs.current = 'waiting';
    ws.select({ unit });
  };

  const deleteDocument = async (doc: PlaybookDocument) => {
    await documentsApi.deleteDocument(doc.id);
    setLive((cur) => (cur ? { ...cur, documents: cur.documents.filter((x) => x.id !== doc.id) } : cur));
    setReExtractNotice('');
    setDeleteNotice(`Deleted ${doc.title}. Recorded in the audit log.`);
    setTimeout(() => docsHeading.current?.focus(), 0);
    void refresh();
    jobs.reload();
  };
  const reExtractDocument = async (doc: PlaybookDocument) => {
    setDeleteNotice('');
    setReExtractNotice('');
    try {
      await documentsApi.reExtract(doc.id);
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      const reason = e instanceof ApiError ? (e.details as { reason?: string } | undefined)?.reason : undefined;
      if (status === 409 && reason === 'deleted') throw new Error('The film file for this document was deleted.');
      if (status === 409) throw new Error('This document is already being processed.');
      if (status === 403) throw new Error('You cannot run extraction for this document.');
      if (status === 0) throw new Error('The server could not be reached. Check your connection and select Run extraction again to retry.');
      throw new Error(describeError(e));
    }
    setReExtractNotice(`Running extraction again for ${doc.title}.`);
    void refresh();
    jobs.reload();
  };
  const client = useMemo(() => createDocumentUploadClient(api), [api]);
  const finishedUpload = () => {
    void refresh();
    jobs.reload();
  };
  const documentTitles = useMemo(() => new Map(documents.map((d) => [d.id, d.title])), [documents]);
  // Changes when an extraction finishes (or a document comes or goes) so the open terms list re-reads by itself; unchanged polls leave it alone.
  const termsReloadKey = useMemo(() => documents.map((d) => `${d.id}:${d.status}:${d.extraction?.termsProposed ?? '-'}`).join('|'), [documents]);

  return (
    <>
      <PageHeader title="Playbook" lede="Documents are uploaded, pages are extracted, and every concept or term is a proposal until a coach approves it. Approved playbook versions are frozen; changes make a new version.">
        <div role="tablist" aria-label="Unit" className="unit-tabs">
          {units.map((u) => (
            <button key={u} type="button" role="tab" aria-selected={ws.unit === u} className="chip" onClick={() => ws.select({ unit: u })}>
              {UNIT_LABELS[u]}
            </button>
          ))}
        </div>
      </PageHeader>
      {teamId ? (
        canUpload ? (
          needsSeason ? (
            <section className="card tight callout gold" data-testid="document-upload-needs-season">
              <h2>Add a season first</h2>
              <p className="small">
                Proposed concepts are kept in a season's playbook version, so upload opens once your team has a season. <Link to={ws.href('/app/schedule')}>Add a season on the Schedule page</Link>, then come back here.
              </p>
            </section>
          ) : (
            <DocumentUpload teamId={teamId} unit={ws.unit} client={client} onFinished={finishedUpload} onShowUnit={showUnit} />
          )
        ) : (
          <UploadNotAllowed role={membership?.role ?? null} />
        )
      ) : null}
      <DataState state={view} label="the playbook">
        {(d) =>
          !d ? (
            <EmptyState title="No team selected." />
          ) : (
            <div className="playbook-layout">
              <section className="card" aria-labelledby="docs-heading">
                <h2 id="docs-heading" ref={docsHeading} tabIndex={-1}>Documents</h2>
                <p className="small save-status saved" role="status" data-testid="delete-notice">
                  {deleteNotice}
                </p>
                <p className="small save-status saved" role="status" data-testid="re-extract-notice">
                  {reExtractNotice}
                </p>
                {d.documents.length === 0 ? (
                  <EmptyState title={`No ${UNIT_LABELS[ws.unit].toLowerCase()} documents uploaded.`}>
                    {canUpload && !needsSeason ? <p className="small muted">Add a PDF, text or Markdown playbook document above to get proposed concepts.</p> : null}
                  </EmptyState>
                ) : (
                  <DocumentList
                    documents={d.documents}
                    jobs={jobs.jobs}
                    polling={jobs.polling}
                    jobsError={jobs.error}
                    onReloadJobs={jobs.reload}
                    api={canUpload ? api : undefined}
                    draftVersion={draftVersion}
                    shownVersionId={versionId}
                    onShowVersion={showVersion}
                    onDeleteDocument={isHead ? deleteDocument : undefined}
                    onReExtract={canDecide ? reExtractDocument : undefined}
                  />
                )}
                {refreshError ? (
                  <p className="small field-error" role="alert">
                    Could not refresh documents: {describeError(refreshError)}{' '}
                    <button type="button" className="link small" onClick={() => void refresh()}>
                      Try again
                    </button>
                  </p>
                ) : null}
              </section>

              <section className="card" aria-labelledby="versions-heading">
                <h2 id="versions-heading">Versions</h2>
                {d.versions.length === 0 ? (
                  <EmptyState title="No playbook version yet." />
                ) : (
                  <ul className="version-list">
                    {d.versions.map((v) => (
                      <li key={v.id}>
                        <button type="button" className={`link${versionId === v.id ? ' current' : ''}`} aria-pressed={versionId === v.id} onClick={() => setVersionId(v.id)}>
                          {v.label}
                        </button>{' '}
                        <StatusBadge value={v.status} />
                        {v.approvedAt ? <span className="small muted"> approved {formatDate(v.approvedAt)}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card concepts" aria-labelledby="concepts-heading">
                <h2 id="concepts-heading" ref={conceptsHeading} tabIndex={-1}>Concepts {versionId ? `in ${d.versions.find((v) => v.id === versionId)?.label ?? ''}` : ''}</h2>
                <DataState state={concepts} label="concepts">
                  {(items) => {
                    const proposed = items.filter((c) => c.status === 'proposed');
                    const approved = items.filter((c) => c.status === 'approved');
                    const rejected = items.filter((c) => c.status === 'rejected');
                    const row = (c: Concept) => <ConceptRow key={c.id} concept={c} canDecide={canDecide} onDecided={concepts.reload} documentTitles={documentTitles} />;
                    return items.length === 0 ? (
                      <EmptyState title="No concepts in this version." />
                    ) : (
                      <>
                        <h3 className="group-head">Proposed ({proposed.length})</h3>
                        {proposed.length === 0 ? <p className="small muted">Nothing waiting for a decision.</p> : null}
                        {proposed.length > 0 && !canDecide ? <p className="small muted">Only the head coach, or a coordinator for this unit, can approve or reject proposals.</p> : null}
                        <ul className="concept-list">{proposed.map(row)}</ul>
                        <h3 className="group-head">Approved ({approved.length})</h3>
                        <ul className="concept-list">{approved.map(row)}</ul>
                        {rejected.length ? (
                          <>
                            <h3 className="group-head">Rejected ({rejected.length})</h3>
                            <ul className="concept-list">{rejected.map(row)}</ul>
                          </>
                        ) : null}
                      </>
                    );
                  }}
                </DataState>
              </section>

              <TermsReview versionId={versionId} versionLabel={d.versions.find((v) => v.id === versionId)?.label ?? ''} canDecide={canDecide} documentTitles={documentTitles} reloadKey={termsReloadKey} />
            </div>
          )
        }
      </DataState>
    </>
  );
}
