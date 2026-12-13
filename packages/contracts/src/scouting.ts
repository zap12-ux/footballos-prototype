import { z } from 'zod';
import { IdSchema, TimestampSchema, UnitSchema } from './common.js';
import { EvidenceRefSchema } from './labels.js';

// §7 Scouting findings and report snapshots ---------------------------------------------

export const FindingKindSchema = z.enum([
  'formation_frequency',
  'play_type_by_formation',
  'tendency_by_situation',
  'strength',
  'weakness',
  'uncertain',
]);
export type FindingKind = z.infer<typeof FindingKindSchema>;

export const ReviewBasisSchema = z.enum(['reviewed_only', 'includes_inferred']);
export type ReviewBasis = z.infer<typeof ReviewBasisSchema>;

export const ScoutingFindingSchema = z
  .object({
    id: IdSchema,
    teamId: IdSchema,
    opponentId: IdSchema,
    gameIds: z.array(IdSchema),
    unit: UnitSchema,
    kind: FindingKindSchema,
    statement: z.string().min(1),
    numerator: z.number().int().nonnegative(),
    denominator: z.number().int().nonnegative(),
    percent: z.number().min(0).max(100).nullable(),
    sampleSize: z.number().int().nonnegative(),
    includedSegmentIds: z.array(IdSchema),
    excludedSegmentIds: z.array(IdSchema),
    excludedReason: z.record(z.string(), z.string()),
    reviewBasis: ReviewBasisSchema,
    /**
     * How many of the `denominator` counted snaps have a coach-reviewed (accepted or corrected)
     * label for every key the finding depends on; the rest are model proposals. Always
     * <= denominator. Optional so snapshots stored before this field existed still parse.
     */
    reviewedCount: z.number().int().nonnegative().optional(),
    supportingEvidence: z.array(EvidenceRefSchema),
    contraryEvidence: z.array(EvidenceRefSchema),
    computedAt: TimestampSchema,
    computeVersion: z.string().min(1),
  })
  .refine((f) => f.numerator <= f.denominator, { message: 'numerator cannot exceed denominator', path: ['numerator'] })
  .refine((f) => f.reviewedCount === undefined || f.reviewedCount <= f.denominator, {
    message: 'reviewedCount cannot exceed denominator',
    path: ['reviewedCount'],
  })
  .refine((f) => (f.denominator === 0 ? f.percent === null : true), {
    message: 'percent must be null when the denominator is 0',
    path: ['percent'],
  });
export type ScoutingFinding = z.infer<typeof ScoutingFindingSchema>;

export const ReportSnapshotSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  opponentId: IdSchema,
  title: z.string().min(1).max(200),
  findings: z.array(ScoutingFindingSchema),
  generatedBy: IdSchema,
  generatedAt: TimestampSchema,
  inputsHash: z.string().min(1),
});
export type ReportSnapshot = z.infer<typeof ReportSnapshotSchema>;

// §14.6 Computed scouting (v0.3) ---------------------------------------------------------

const idList = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
  z.array(IdSchema),
);

/**
 * Down-and-distance filter (v2 backlog C-03). Definitions, in yards to go:
 * 1st and 10 = down 1, distance 10; 2nd and long = down 2, distance 7 or more;
 * 3rd and short = down 3, distance 3 or less. A play with a missing or unknown down or
 * distance (under the chosen review basis) is left out of a filtered report, never guessed.
 */
export const SituationFilterSchema = z.enum(['all', 'first_and_ten', 'second_and_long', 'third_and_short']);
export type SituationFilter = z.infer<typeof SituationFilterSchema>;

export const ScoutingQuerySchema = z.object({
  unit: UnitSchema,
  situation: SituationFilterSchema.default('all'),
  reviewBasis: ReviewBasisSchema.default('reviewed_only'),
  /** Comma-separated game ids; omitted = every game against the opponent. */
  gameIds: idList.optional(),
});
export type ScoutingQuery = z.infer<typeof ScoutingQuerySchema>;

export const ScoutingResponseSchema = z.object({
  findings: z.array(ScoutingFindingSchema),
  games: z.array(z.object({ gameId: IdSchema, assetIds: z.array(IdSchema) })),
  sampleSize: z.number().int().nonnegative(),
  /** Echo of the filter the findings were computed under; absent on older servers. */
  situation: SituationFilterSchema.optional(),
  computedAt: TimestampSchema,
  computeVersion: z.string().min(1),
});
export type ScoutingResponse = z.infer<typeof ScoutingResponseSchema>;

export const CreateSnapshotRequestSchema = z.object({
  title: z.string().trim().min(1).max(200),
  /** Omitted = findings for all three units are included. */
  unit: UnitSchema.optional(),
  reviewBasis: ReviewBasisSchema.default('reviewed_only'),
  gameIds: z.array(IdSchema).optional(),
});
export type CreateSnapshotRequest = z.infer<typeof CreateSnapshotRequestSchema>;
