import { and, asc, eq } from 'drizzle-orm';
import type { CreatePlayCommentRequest, PlayComment } from '@footballos/contracts';
import type { AppContext } from '../context.js';
import type { Db } from '../db/db.js';
import { playComments } from '../db/schema.js';
import { errors } from '../errors.js';
import { writeAudit } from './audit.js';
import type { SegmentRow } from './segments.js';
import { getUser } from './users.js';

export type PlayCommentRow = typeof playComments.$inferSelect;

export function serializePlayComment(ctx: AppContext, c: PlayCommentRow): PlayComment {
  const author = getUser(ctx, c.authorUserId);
  return {
    id: c.id, segmentId: c.segmentId, parentId: c.parentId, authorUserId: c.authorUserId, authorName: author?.displayName ?? 'Former staff member',
    body: c.body, createdAt: c.createdAt, editedAt: null, resolvedAt: c.parentId ? null : c.resolvedAt,
  };
}

export function listPlayComments(db: Db, segmentId: string): PlayCommentRow[] {
  return db.select().from(playComments).where(eq(playComments.segmentId, segmentId)).orderBy(asc(playComments.createdAt)).all();
}

export function getPlayComment(db: Db, id: string): PlayCommentRow | undefined {
  return db.select().from(playComments).where(eq(playComments.id, id)).get();
}

export function createPlayComment(ctx: AppContext, actorUserId: string, s: SegmentRow, body: CreatePlayCommentRequest): PlayCommentRow {
  if (body.parentId) {
    const parent = ctx.db.select().from(playComments).where(and(eq(playComments.id, body.parentId), eq(playComments.segmentId, s.id))).get();
    if (!parent) throw errors.validation('parentId is not a comment on this play');
    if (parent.parentId) throw errors.validation('Replies cannot be nested; reply to the thread root');
  }
  const row: PlayCommentRow = {
    id: crypto.randomUUID(), teamId: s.teamId, segmentId: s.id, parentId: body.parentId ?? null, authorUserId: actorUserId, body: body.body,
    createdAt: ctx.now().toISOString(), resolvedAt: null, resolvedBy: null,
  };
  ctx.db.insert(playComments).values(row).run();
  writeAudit(ctx, { teamId: s.teamId, actorUserId, action: 'play.comment_created', targetType: 'play_comment', targetId: row.id, details: { segmentId: s.id, parentId: row.parentId } });
  return row;
}

function requireRoot(c: PlayCommentRow): void {
  if (c.parentId) throw errors.validation('Only a thread root can be resolved or reopened');
}

export function resolvePlayComment(ctx: AppContext, actorUserId: string, c: PlayCommentRow): PlayCommentRow {
  requireRoot(c);
  if (c.resolvedAt) return c;
  const nowIso = ctx.now().toISOString();
  ctx.db.update(playComments).set({ resolvedAt: nowIso, resolvedBy: actorUserId }).where(eq(playComments.id, c.id)).run();
  writeAudit(ctx, { teamId: c.teamId, actorUserId, action: 'play.comment_resolved', targetType: 'play_comment', targetId: c.id, details: { segmentId: c.segmentId } });
  return { ...c, resolvedAt: nowIso, resolvedBy: actorUserId };
}

export function reopenPlayComment(ctx: AppContext, actorUserId: string, c: PlayCommentRow): PlayCommentRow {
  requireRoot(c);
  if (!c.resolvedAt) return c;
  ctx.db.update(playComments).set({ resolvedAt: null, resolvedBy: null }).where(eq(playComments.id, c.id)).run();
  writeAudit(ctx, { teamId: c.teamId, actorUserId, action: 'play.comment_reopened', targetType: 'play_comment', targetId: c.id, details: { segmentId: c.segmentId } });
  return { ...c, resolvedAt: null, resolvedBy: null };
}
