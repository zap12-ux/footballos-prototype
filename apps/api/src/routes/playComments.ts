import { Hono } from 'hono';
import { z } from 'zod';
import { CreatePlayCommentRequestSchema, IdSchema } from '@footballos/contracts';
import type { AppContext } from '../context.js';
import { errors } from '../errors.js';
import { zv } from '../http/validate.js';
import { requireAuth, requireMembership, type AppEnv } from '../http/guards.js';
import { requireSegment } from '../services/segments.js';
import { createPlayComment, getPlayComment, listPlayComments, reopenPlayComment, resolvePlayComment, serializePlayComment } from '../services/playComments.js';
import { teamIdsOf } from './media.js';

const segmentParam = z.object({ id: IdSchema });
const idParam = z.object({ id: IdSchema });

/** Threaded coach comments on a play (authenticated, team-scoped; every role may read and comment). */
export function playCommentRoutes(ctx: AppContext) {
  const requireComment = (auth: AppEnv['Variables']['auth'], id: string) => {
    const comment = getPlayComment(ctx.db, id);
    if (!comment || !teamIdsOf(auth).includes(comment.teamId)) throw errors.notFound('Comment');
    requireMembership(auth, comment.teamId);
    return comment;
  };
  return new Hono<AppEnv>()
    .use('*', requireAuth(ctx))
    .get('/segments/:id/comments', zv('param', segmentParam), (c) => {
      const s = requireSegment(ctx, c.req.valid('param').id, teamIdsOf(c.var.auth));
      requireMembership(c.var.auth, s.teamId);
      return c.json({ items: listPlayComments(ctx.db, s.id).map((r) => serializePlayComment(ctx, r)) }, 200);
    })
    .post('/segments/:id/comments', zv('param', segmentParam), zv('json', CreatePlayCommentRequestSchema), (c) => {
      const s = requireSegment(ctx, c.req.valid('param').id, teamIdsOf(c.var.auth));
      requireMembership(c.var.auth, s.teamId);
      return c.json({ comment: serializePlayComment(ctx, createPlayComment(ctx, c.var.auth.user.id, s, c.req.valid('json'))) }, 201);
    })
    .post('/play-comments/:id/resolve', zv('param', idParam), (c) => {
      const comment = requireComment(c.var.auth, c.req.valid('param').id);
      return c.json({ comment: serializePlayComment(ctx, resolvePlayComment(ctx, c.var.auth.user.id, comment)) }, 200);
    })
    .post('/play-comments/:id/reopen', zv('param', idParam), (c) => {
      const comment = requireComment(c.var.auth, c.req.valid('param').id);
      return c.json({ comment: serializePlayComment(ctx, reopenPlayComment(ctx, c.var.auth.user.id, comment)) }, 200);
    });
}
