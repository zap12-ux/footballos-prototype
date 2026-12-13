import { useId, useState } from 'react';
import type { Api } from '../api/api';
import { useAction, useResource } from '../api/hooks';
import type { PlayComment } from '../api/contracts';
import { SaveStatus, formatDateTime } from '../components/shell/ui';
import { useWorkspace } from '../workspace/WorkspaceContext';
import { draftKeys, useDraft } from '../workspace/drafts';

/** Text box for a new thread or a reply. The text is a kept draft until posted or discarded. */
function Composer({ api, segmentId, parentId, label, onPosted }: { api: Api; segmentId: string; parentId?: string; label: string; onPosted: () => void }) {
  const id = useId();
  const [draft, setDraft, clearDraft] = useDraft<string>(draftKeys.playComment(segmentId, parentId ?? 'new'));
  const body = draft ?? '';
  const post = useAction(async () => {
    const c = await api.playComments.create(segmentId, parentId ? { body, parentId } : { body });
    clearDraft();
    onPosted();
    return c;
  });
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void post.run();
      }}
    >
      <label htmlFor={`${id}-body`}>{label}</label>
      <textarea id={`${id}-body`} value={body} onChange={(e) => (e.target.value === '' ? clearDraft() : setDraft(e.target.value))} rows={parentId ? 2 : 3} maxLength={4000} />
      <div className="btn-row">
        <button type="submit" disabled={post.status === 'saving' || !body.trim()}>
          {parentId ? 'Post reply' : 'Post comment'}
        </button>
        {body.trim() ? (
          <>
            <span className="small muted" data-testid="play-comment-draft-kept">Unposted text kept until you post or discard it.</span>
            <button type="button" className="link small" onClick={clearDraft}>
              Discard
            </button>
          </>
        ) : null}
        <SaveStatus status={post.status} error={post.error} savedText="Posted" />
      </div>
    </form>
  );
}

function Thread({ api, root, replies, tz, onChanged }: { api: Api; root: PlayComment; replies: PlayComment[]; tz?: string; onChanged: () => void }) {
  const [replyDraft] = useDraft<string>(draftKeys.playComment(root.segmentId, root.id));
  const [replying, setReplying] = useState(false);
  const toggle = useAction(async () => {
    const next = root.resolvedAt ? await api.playComments.reopen(root.id) : await api.playComments.resolve(root.id);
    onChanged();
    return next;
  });
  const meta = (c: PlayComment) => (
    <p className="small">
      <strong>{c.authorName}</strong> · {formatDateTime(c.createdAt, tz)}
    </p>
  );
  return (
    <li className={root.resolvedAt ? 'resolved' : undefined}>
      {meta(root)}
      <p>{root.body}</p>
      {replies.length > 0 ? (
        <ul className="comment-list comment-replies" aria-label={`Replies from ${root.authorName}`}>
          {replies.map((r) => (
            <li key={r.id}>
              {meta(r)}
              <p>{r.body}</p>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="btn-row">
        {root.resolvedAt ? <span className="small muted">Resolved {formatDateTime(root.resolvedAt, tz)}</span> : null}
        <button type="button" className="link small" onClick={() => setReplying((v) => !v)} aria-label={`Reply to comment by ${root.authorName}`} aria-expanded={replying || Boolean(replyDraft)}>
          Reply
        </button>
        <button type="button" className="small" onClick={() => void toggle.run()} disabled={toggle.status === 'saving'} aria-label={`${root.resolvedAt ? 'Reopen' : 'Resolve'} thread from ${root.authorName}`}>
          {root.resolvedAt ? 'Reopen' : 'Resolve'}
        </button>
        <SaveStatus status={toggle.status} error={toggle.error} savedText={root.resolvedAt ? 'Resolved' : 'Reopened'} />
      </div>
      {replying || replyDraft ? <Composer api={api} segmentId={root.segmentId} parentId={root.id} label={`Reply to ${root.authorName}`} onPosted={onChanged} /> : null}
    </li>
  );
}

/** Threaded comments on the selected play: reply, resolve and reopen. Refreshes in place so the queue stays mounted. */
export function PlayComments({ api, segmentId, playNumber }: { api: Api; segmentId: string; playNumber: number }) {
  const id = useId();
  const tz = useWorkspace().team?.timezone;
  const res = useResource(() => api.playComments.list(segmentId), [api, segmentId]);
  const items = res.data ?? [];
  const roots = items.filter((c) => !c.parentId);
  const open = roots.filter((c) => !c.resolvedAt);
  const ordered = [...open, ...roots.filter((c) => c.resolvedAt)];
  return (
    <section className="card comments" aria-labelledby={`${id}-h`} data-testid="play-comments">
      <h3 id={`${id}-h`}>
        Comments on play {playNumber}
        {res.status === 'ready' ? <span className="small muted"> ({open.length} open)</span> : null}
      </h3>
      {res.status === 'loading' ? (
        <p className="small muted" role="status">
          Loading comments…
        </p>
      ) : null}
      {res.status === 'error' ? (
        <div role="alert">
          <p className="small">Could not load comments.</p>
          <button type="button" onClick={res.reload}>
            Try again
          </button>
        </div>
      ) : null}
      {res.status === 'ready' ? (
        <>
          {roots.length === 0 ? <p className="small muted">No comments on this play yet.</p> : null}
          <ul className="comment-list">
            {ordered.map((root) => (
              <Thread key={root.id} api={api} root={root} replies={items.filter((c) => c.parentId === root.id)} tz={tz} onChanged={res.refresh} />
            ))}
          </ul>
          <Composer api={api} segmentId={segmentId} label="New comment" onPosted={res.refresh} />
        </>
      ) : null}
    </section>
  );
}
