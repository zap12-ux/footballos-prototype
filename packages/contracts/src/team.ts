import { z } from 'zod';
import { DateOnlySchema, EnvironmentKindSchema, IdSchema, TimestampSchema, VersionSchema } from './common.js';

// §4 Team, season, schedule ---------------------------------------------------------------

export const TeamLevelSchema = z.enum(['high_school', 'college', 'other']);
export type TeamLevel = z.infer<typeof TeamLevelSchema>;

export const TeamSchema = z.object({
  id: IdSchema,
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().min(1).max(32),
  level: TeamLevelSchema,
  environmentKind: EnvironmentKindSchema,
  /** IANA time zone, e.g. `America/New_York`. */
  timezone: z.string().min(1).max(64),
  createdAt: TimestampSchema,
});
export type Team = z.infer<typeof TeamSchema>;

export const SeasonSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  label: z.string().trim().min(1).max(32),
  startsOn: DateOnlySchema,
  endsOn: DateOnlySchema,
  isCurrent: z.boolean(),
});
export type Season = z.infer<typeof SeasonSchema>;

export const OpponentSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().min(1).max(32),
  notes: z.string().max(4000),
});
export type Opponent = z.infer<typeof OpponentSchema>;

export const GameKindSchema = z.enum(['regular', 'bye', 'scrimmage', 'playoff', 'other']);
export type GameKind = z.infer<typeof GameKindSchema>;

export const GameLocationSchema = z.enum(['home', 'away', 'neutral']);
export type GameLocation = z.infer<typeof GameLocationSchema>;

export const GameStatusSchema = z.enum(['scheduled', 'rescheduled', 'postponed', 'canceled', 'final']);
export type GameStatus = z.infer<typeof GameStatusSchema>;

export const GameOutcomeSchema = z.enum(['win', 'loss', 'tie']);
export type GameOutcome = z.infer<typeof GameOutcomeSchema>;

export const GameResultSchema = z
  .object({
    ourScore: z.number().int().nonnegative(),
    theirScore: z.number().int().nonnegative(),
    outcome: GameOutcomeSchema,
  })
  .refine(
    (r) =>
      (r.outcome === 'win' && r.ourScore > r.theirScore) ||
      (r.outcome === 'loss' && r.ourScore < r.theirScore) ||
      (r.outcome === 'tie' && r.ourScore === r.theirScore),
    { message: 'outcome must agree with the scores' },
  );
export type GameResult = z.infer<typeof GameResultSchema>;

export const ScheduledGameSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  seasonId: IdSchema,
  week: z.number().int().min(0).max(52).nullable(),
  kind: GameKindSchema,
  opponentId: IdSchema.nullable(),
  location: GameLocationSchema.nullable(),
  scheduledAt: TimestampSchema.nullable(),
  status: GameStatusSchema,
  result: GameResultSchema.nullable(),
  notes: z.string().max(4000),
  version: VersionSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});
export type ScheduledGame = z.infer<typeof ScheduledGameSchema>;

/** 1:1 with ScheduledGame; stable id. All film, scouting and plans hang off gameId, never off the date. */
export const GameWorkspaceSchema = z.object({
  id: IdSchema,
  gameId: IdSchema,
  teamId: IdSchema,
});
export type GameWorkspace = z.infer<typeof GameWorkspaceSchema>;

/** Computed in application code from `status:'final'` games; bye and canceled games are excluded. Never stored. */
export const SeasonRecordSchema = z.object({
  wins: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  ties: z.number().int().nonnegative(),
  /** Number of final games the record is computed from. */
  played: z.number().int().nonnegative(),
});
export type SeasonRecord = z.infer<typeof SeasonRecordSchema>;

export const ImportRowErrorSchema = z.object({
  /** 1-based data row number (header row excluded). */
  row: z.number().int().positive(),
  column: z.string().nullable(),
  message: z.string().min(1),
});
export type ImportRowError = z.infer<typeof ImportRowErrorSchema>;

export const ScheduleImportStatusSchema = z.enum(['previewed', 'applied', 'discarded']);
export type ScheduleImportStatus = z.infer<typeof ScheduleImportStatusSchema>;

/** Target fields a schedule import column can be mapped to. */
export const ScheduleImportFieldSchema = z.enum(['week', 'date', 'time', 'opponent', 'location', 'kind', 'notes', 'ignore']);
export type ScheduleImportField = z.infer<typeof ScheduleImportFieldSchema>;

/** One parsed, validated row of a previewed import (what `apply` will create). */
export const ScheduleImportRowSchema = z.object({
  row: z.number().int().positive(),
  week: z.number().int().min(0).max(52).nullable(),
  kind: GameKindSchema,
  opponentName: z.string().nullable(),
  location: GameLocationSchema.nullable(),
  scheduledAt: TimestampSchema.nullable(),
  notes: z.string(),
});
export type ScheduleImportRow = z.infer<typeof ScheduleImportRowSchema>;

export const ScheduleImportSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  seasonId: IdSchema,
  filename: z.string().min(1).max(255),
  status: ScheduleImportStatusSchema,
  /** source column header → target field */
  mapping: z.record(z.string(), ScheduleImportFieldSchema),
  rowCount: z.number().int().nonnegative(),
  rows: z.array(ScheduleImportRowSchema),
  errors: z.array(ImportRowErrorSchema),
  createdAt: TimestampSchema,
});
export type ScheduleImport = z.infer<typeof ScheduleImportSchema>;

// Request shapes ---------------------------------------------------------------------------

export const CreateSeasonRequestSchema = z
  .object({
    label: z.string().trim().min(1).max(32),
    startsOn: DateOnlySchema,
    endsOn: DateOnlySchema,
    isCurrent: z.boolean().default(false),
  })
  .refine((s) => s.startsOn <= s.endsOn, { message: 'startsOn must not be after endsOn', path: ['endsOn'] });
export type CreateSeasonRequest = z.infer<typeof CreateSeasonRequestSchema>;

export const CreateOpponentRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  shortName: z.string().trim().min(1).max(32).optional(),
  notes: z.string().max(4000).default(''),
});
export type CreateOpponentRequest = z.infer<typeof CreateOpponentRequestSchema>;

export const CreateGameRequestSchema = z.object({
  week: z.number().int().min(0).max(52).nullable().default(null),
  kind: GameKindSchema.default('regular'),
  opponentId: IdSchema.nullable().default(null),
  location: GameLocationSchema.nullable().default(null),
  scheduledAt: TimestampSchema.nullable().default(null),
  notes: z.string().max(4000).default(''),
});
export type CreateGameRequest = z.infer<typeof CreateGameRequestSchema>;

export const PatchGameRequestSchema = z.object({
  expectedVersion: VersionSchema,
  week: z.number().int().min(0).max(52).nullable().optional(),
  kind: GameKindSchema.optional(),
  opponentId: IdSchema.nullable().optional(),
  location: GameLocationSchema.nullable().optional(),
  scheduledAt: TimestampSchema.nullable().optional(),
  status: GameStatusSchema.optional(),
  result: GameResultSchema.nullable().optional(),
  notes: z.string().max(4000).optional(),
});
export type PatchGameRequest = z.infer<typeof PatchGameRequestSchema>;

export const ScheduleImportPreviewRequestSchema = z.object({
  seasonId: IdSchema,
  filename: z.string().trim().min(1).max(255),
  /** Raw CSV text (UTF-8). Excel and PDF files go through `POST /teams/:teamId/schedule-imports/file` instead. */
  content: z.string().min(1).max(2_000_000),
  /** Optional explicit header → field mapping; headers are auto-detected when omitted. */
  mapping: z.record(z.string(), ScheduleImportFieldSchema).optional(),
});
export type ScheduleImportPreviewRequest = z.infer<typeof ScheduleImportPreviewRequestSchema>;

/** Largest schedule file `POST /teams/:teamId/schedule-imports/file` reads (the body is the raw file). */
export const SCHEDULE_FILE_MAX_BYTES = 5 * 1024 * 1024;

/** Query of the file route: the body is the raw `.xlsx`, `.pdf` or `.csv` file, `application/octet-stream`. */
export const ScheduleFileImportQuerySchema = z.object({
  seasonId: IdSchema,
  filename: z.string().trim().min(1).max(255),
});
export type ScheduleFileImportQuery = z.infer<typeof ScheduleFileImportQuerySchema>;

/** The file is converted to the same rows as the CSV route and previewed; nothing is saved until the apply call. */
export const ScheduleFileImportResponseSchema = z.object({
  import: ScheduleImportSchema,
  source: z.enum(['xlsx', 'pdf', 'csv']),
  /** Plain-language notes on how the file was read (assumed year, skipped lines, OCR); show them with the preview. */
  warnings: z.array(z.string()),
});
export type ScheduleFileImportResponse = z.infer<typeof ScheduleFileImportResponseSchema>;

export const ScheduleImportApplyRequestSchema = z.object({
  /** When false (default) an import with row errors is refused with `409 conflict`. */
  skipInvalidRows: z.boolean().default(false),
});
export type ScheduleImportApplyRequest = z.infer<typeof ScheduleImportApplyRequestSchema>;

export const ScheduleImportApplyResultSchema = z.object({
  import: ScheduleImportSchema,
  createdGameIds: z.array(IdSchema),
  createdOpponentIds: z.array(IdSchema),
  skippedRows: z.array(z.number().int().positive()),
});
export type ScheduleImportApplyResult = z.infer<typeof ScheduleImportApplyResultSchema>;

// Ops ---------------------------------------------------------------------------------------

export const UsageSchema = z.object({
  teamId: IdSchema,
  /** `YYYY-MM` in UTC. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** Null when inference runs locally (Ollama) and no spend cap applies. */
  monthlyCostCapUsd: z.number().nonnegative().nullable(),
  jobsSucceeded: z.number().int().nonnegative(),
  jobsFailed: z.number().int().nonnegative(),
  byKind: z.array(
    z.object({
      kind: z.string(),
      inputTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
      costUsd: z.number().nonnegative(),
    }),
  ),
});
export type Usage = z.infer<typeof UsageSchema>;

export const HealthSchema = z.object({
  ok: z.literal(true),
  environment: z.enum(['development', 'demo', 'research', 'production']),
  version: z.string(),
  now: TimestampSchema,
});
export type Health = z.infer<typeof HealthSchema>;

// §14.7 Team settings (v0.3) --------------------------------------------------------------

export const UploadLimitsSchema = z.object({
  maxUploadBytes: z.number().int().positive(),
  uploadChunkBytes: z.number().int().positive(),
  allowedVideoContainers: z.array(z.string().min(1)),
  uploadTtlHours: z.number().positive(),
});
export type UploadLimits = z.infer<typeof UploadLimitsSchema>;

export const TeamSettingsSchema = z.object({
  /** Days after upload at which originals and proxies are deleted by the worker; null = kept until the head coach deletes (owner decision 2026-10-25). */
  retentionDays: z.number().int().positive().nullable(),
  /** Server limits (from the API environment); informational. */
  uploadLimits: UploadLimitsSchema,
  version: VersionSchema,
});
export type TeamSettings = z.infer<typeof TeamSettingsSchema>;

export const PatchTeamSettingsRequestSchema = z.object({
  expectedVersion: VersionSchema,
  retentionDays: z.number().int().min(1).max(3650).nullable().optional(),
});
export type PatchTeamSettingsRequest = z.infer<typeof PatchTeamSettingsRequestSchema>;
