import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAction, useResource } from '../../api/hooks';
import type { Term } from '../../api/contracts';
import { termsApi, type TermsApi } from '../../api/terms';
import { DataState, EmptyState, SaveStatus, StatusBadge } from '../shell/ui';

const TERM_NAME_MAX = 120; // PatchTermRequestSchema.term
const TERM_DEFINITION_MAX = 4000; // PatchTermRequestSchema.definition
const STATUS_LABEL = { proposed: 'Proposed', approved: 'Approved', rejected: 'Rejected' } as const;

function sourceText(term: Term, documentTitles: Map<string, string>) {
  return term.sources.map((s) => `${documentTitles.get(s.documentId) ? `${documentTitles.get(s.documentId)}, ` : ''}page ${s.pageNumber}${s.excerpt ? ` — “${s.excerpt}”` : ''}`).join('; ');
}

function TermRow({ term, canDecide, documentTitles, api, onDecided, onEdited }: { term: Term; canDecide: boolean; documentTitles: Map<string, string>; api: TermsApi; onDecided: (next: Term) => void; onEdited: (next: Term) => void }) {
  const decide = useAction(async (status: 'approved' | 'rejected') => {
    const next = await api.decide(term, status);
    onDecided(next);
    return next;
  });
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(term.term);
  const [definition, setDefinition] = useState(term.definition);
  const [problem, setProblem] = useState<{ name?: string; definition?: string }>({});
  const nameField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const focusEdit = useRef(false);
  const save = useAction(async () => {
    const next = await api.edit(term, { term: name.trim(), definition });
    onEdited(next);
    setEditing(false);
    focusEdit.current = true;
    return next;
  });
  useEffect(() => {
    if (editing) nameField.current?.focus();
    else if (focusEdit.current) {
      focusEdit.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  const open = () => {
    setName(term.term);
    setDefinition(term.definition);
    setProblem({});
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    focusEdit.current = true;
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: { name?: string; definition?: string } = {};
    if (!name.trim()) found.name = 'Enter the term name.';
    else if (name.trim().length > TERM_NAME_MAX) found.name = `Keep the term name to ${TERM_NAME_MAX} characters or fewer.`;
    if (!definition.trim()) found.definition = 'Enter a definition.';
    else if (definition.length > TERM_DEFINITION_MAX) found.definition = `Keep the definition to ${TERM_DEFINITION_MAX} characters or fewer.`;
    setProblem(found);
    if (found.name || found.definition) return;
    void save.run();
  };
  const editable = term.status === 'proposed' && canDecide;
  if (editing) {
    return (
      <li className={`concept status-${term.status}`} data-testid={`term-${term.id}`}>
        <form onSubmit={submit} noValidate aria-label={`Edit term ${term.term}`}>
          <p>
            <label htmlFor={`term-name-${term.id}`}>Term name</label>
            <input id={`term-name-${term.id}`} ref={nameField} value={name} onChange={(e) => setName(e.target.value)} aria-invalid={problem.name ? true : undefined} aria-describedby={problem.name ? `term-name-err-${term.id}` : undefined} />
            {problem.name ? <span id={`term-name-err-${term.id}`} className="small field-error">{problem.name}</span> : null}
          </p>
          <p>
            <label htmlFor={`term-def-${term.id}`}>Definition</label>
            <textarea id={`term-def-${term.id}`} rows={3} value={definition} onChange={(e) => setDefinition(e.target.value)} aria-invalid={problem.definition ? true : undefined} aria-describedby={problem.definition ? `term-def-err-${term.id}` : undefined} />
            {problem.definition ? <span id={`term-def-err-${term.id}`} className="small field-error">{problem.definition}</span> : null}
          </p>
          <div className="btn-row">
            <button type="submit" className="primary" disabled={save.status === 'saving'}>
              Save
            </button>
            <button type="button" onClick={cancel} disabled={save.status === 'saving'}>
              Cancel
            </button>
            <SaveStatus status={save.status} error={save.error} />
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className={`concept status-${term.status}`} data-testid={`term-${term.id}`}>
      <p>
        <strong>{term.term}</strong> <StatusBadge value={term.status} label={STATUS_LABEL[term.status]} />
      </p>
      <p>{term.definition || <span className="muted">No definition was found.</span>}</p>
      {term.sources.length ? <p className="small muted">Source: {sourceText(term, documentTitles)}. Extracted text is unreviewed until a coach approves it.</p> : null}
      {term.note ? <p className="small muted">{term.note}</p> : null}
      {term.status === 'proposed' && canDecide ? (
        <div className="btn-row">
          <button type="button" className="accept" aria-label={`Accept term ${term.term}`} disabled={decide.status === 'saving'} onClick={() => void decide.run('approved')}>
            Accept
          </button>
          <button type="button" className="danger" aria-label={`Reject term ${term.term}`} disabled={decide.status === 'saving'} onClick={() => void decide.run('rejected')}>
            Reject
          </button>
          {editable ? (
            <button type="button" ref={editButton} aria-label={`Edit term ${term.term}`} disabled={decide.status === 'saving'} onClick={open}>
              Edit
            </button>
          ) : null}
          <SaveStatus status={decide.status} error={decide.error} />
        </div>
      ) : null}
    </li>
  );
}

export function TermsReview({ versionId, versionLabel, canDecide, documentTitles, api = termsApi, reloadKey = '' }: { versionId: string | null; versionLabel: string; canDecide: boolean; documentTitles: Map<string, string>; api?: TermsApi; reloadKey?: string }) {
  const state = useResource(async () => (versionId ? api.list(versionId) : []), [api, versionId, reloadKey]);
  const [decided, setDecided] = useState<Record<string, Term>>({});
  const [announcement, setAnnouncement] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    setDecided({});
    setAnnouncement('');
  }, [versionId, state.data]);

  const onDecided = (next: Term) => {
    setDecided((cur) => ({ ...cur, [next.id]: next }));
    setAnnouncement(`${next.status === 'approved' ? 'Accepted' : 'Rejected'} term ${next.term}.`);
    // The row moves to another group and its buttons go away, so keep focus on the section.
    setTimeout(() => heading.current?.focus(), 0);
  };

  const onEdited = (next: Term) => {
    setDecided((cur) => ({ ...cur, [next.id]: next }));
    setAnnouncement(`Saved term ${next.term}.`);
  };

  const items = (state.data ?? []).map((t) => decided[t.id] ?? t);
  const ready = state.status === 'ready';
  return (
    <section className="card concepts" aria-labelledby="terms-heading" data-testid="terms-review">
      <h2 id="terms-heading" ref={heading} tabIndex={-1}>
        {ready ? `Terms (${items.length})` : 'Terms'}
        {versionLabel ? ` in ${versionLabel}` : ''}
      </h2>
      <p className="small save-status saved" role="status">
        {announcement}
      </p>
      <DataState state={state} label="terms">
        {() => {
          if (items.length === 0) return <EmptyState title="No terms were found in this document." />;
          const group = (status: Term['status']) => items.filter((t) => t.status === status);
          const row = (t: Term) => <TermRow key={t.id} term={t} canDecide={canDecide} documentTitles={documentTitles} api={api} onDecided={onDecided} onEdited={onEdited} />;
          const proposed = group('proposed');
          return (
            <>
              <h3 className="group-head">Proposed ({proposed.length})</h3>
              {proposed.length === 0 ? <p className="small muted">Nothing waiting for a decision.</p> : null}
              {proposed.length > 0 && !canDecide ? <p className="small muted">Only the head coach, or a coordinator for this unit, can accept or reject terms.</p> : null}
              <ul className="concept-list">{proposed.map(row)}</ul>
              {(['approved', 'rejected'] as const).map((s) =>
                group(s).length ? (
                  <div key={s}>
                    <h3 className="group-head">
                      {STATUS_LABEL[s]} ({group(s).length})
                    </h3>
                    <ul className="concept-list">{group(s).map(row)}</ul>
                  </div>
                ) : null,
              )}
            </>
          );
        }}
      </DataState>
    </section>
  );
}

