import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.js';

// Play comments: threaded coach comments on a play (play_segments row). One level of replies only.

export const PlayCommentBodySchema = z.string().trim().min(1).max(4000);

export const PlayCommentSchema = z.object({
  id: IdSchema,
  segmentId: IdSchema,
  /** Null for a thread root; a reply points at its root (replies cannot be nested). */
  parentId: IdSchema.nullable(),
  authorUserId: IdSchema,
  /** Display name resolved by the server. */
  authorName: z.string().min(1).max(200),
  body: z.string().min(1).max(4000),
  createdAt: TimestampSchema,
  editedAt: TimestampSchema.nullable(),
  /** Set on a thread root only; resolving the root resolves its thread. Replies are always null. */
  resolvedAt: TimestampSchema.nullable(),
});
export type PlayComment = z.infer<typeof PlayCommentSchema>;

export const CreatePlayCommentRequestSchema = z.object({
  body: PlayCommentBodySchema,
  parentId: IdSchema.optional(),
});
export type CreatePlayCommentRequest = z.infer<typeof CreatePlayCommentRequestSchema>;

export const PlayCommentListResponseSchema = z.object({ items: z.array(PlayCommentSchema) });
export type PlayCommentListResponse = z.infer<typeof PlayCommentListResponseSchema>;

export const PlayCommentResponseSchema = z.object({ comment: PlayCommentSchema });
export type PlayCommentResponse = z.infer<typeof PlayCommentResponseSchema>;
