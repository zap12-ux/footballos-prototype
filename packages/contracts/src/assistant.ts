import { z } from 'zod';
import { IdSchema, UnitSchema } from './common.js';

// Assistant chat (§16) ------------------------------------------------------------------------
// A team-scoped question-and-answer helper over the signed-in coach's own records and the
// product guide. The server builds the data context from the database for the caller's team
// only; the browser keeps the conversation and sends it back whole on every turn (the server
// is stateless). The model never writes a record; it only answers.

export const AssistantRoleSchema = z.enum(['user', 'assistant']);
export type AssistantRole = z.infer<typeof AssistantRoleSchema>;

export const AssistantMessageSchema = z.object({
  role: AssistantRoleSchema,
  content: z.string().trim().min(1).max(4000),
});
export type AssistantMessage = z.infer<typeof AssistantMessageSchema>;

/** What the coach is looking at, so answers about "this game" or "this unit" resolve. */
export const AssistantContextSchema = z.object({
  seasonId: IdSchema.nullable().default(null),
  gameId: IdSchema.nullable().default(null),
  opponentId: IdSchema.nullable().default(null),
  unit: UnitSchema.nullable().default(null),
  /** Current workspace path, e.g. `/app/film`; used only to tailor navigation help. */
  page: z.string().max(200).nullable().default(null),
});
export type AssistantContext = z.infer<typeof AssistantContextSchema>;

export const AssistantAskRequestSchema = z.object({
  /** Whole conversation so far, oldest first, ending with the coach's new question. */
  messages: z.array(AssistantMessageSchema).min(1).max(40).refine((m) => m[m.length - 1]!.role === 'user', 'the last message must be the coach\'s question'),
  context: AssistantContextSchema.default({ seasonId: null, gameId: null, opponentId: null, unit: null, page: null }),
});
export type AssistantAskRequest = z.infer<typeof AssistantAskRequestSchema>;

export const AssistantAskResponseSchema = z.object({
  reply: z.string(),
  /** The model tag that answered, as the local model server reports it. */
  model: z.string(),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
  /** Names of the data sections that were placed in the model's context (e.g. "schedule", "film: 3 assets"), so the UI can say what the answer could draw on. */
  contextSections: z.array(z.string()),
});
export type AssistantAskResponse = z.infer<typeof AssistantAskResponseSchema>;
