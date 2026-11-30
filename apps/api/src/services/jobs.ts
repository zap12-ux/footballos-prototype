import type { ProcessingJob } from '@footballos/contracts';
import type { Job } from '@footballos/media';
import type { AppContext } from '../context.js';
import { errors } from '../errors.js';

function skippedOf(j: Job): ProcessingJob['skipped'] {
  if (j.kind !== 'infer_labels' || j.status !== 'succeeded') return undefined;
  const raw = (j.result as { skipped?: unknown } | null)?.skipped;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  return raw.slice(0, 1000).map((s: { segmentId: string; reason: string; detail?: string }) => ({ segmentId: s.segmentId, reason: String(s.reason), detail: String(s.detail ?? '').slice(0, 500) }));
}

export function serializeJob(j: Job): ProcessingJob {
  const skipped = skippedOf(j);
  return {
    id: j.id, teamId: j.teamId, assetId: j.assetId, kind: j.kind as ProcessingJob['kind'], status: j.status, progress: j.progress, attempt: j.attempt,
    maxAttempts: j.maxAttempts, leaseExpiresAt: j.leaseExpiresAt, workerId: j.workerId, idempotencyKey: j.idempotencyKey, configVersion: j.configVersion,
    error: j.error, requestedBy: j.requestedBy || null, createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt, canceledAt: j.canceledAt,
    notBeforeAt: j.notBeforeAt, cancelRequestedAt: j.cancelRequestedAt,
    ...(skipped ? { skipped } : {}),
  };
}

export async function requireJob(ctx: AppContext, jobId: string, teamIds: string[]): Promise<Job> {
  const job = await ctx.jobStore.get(jobId);
  if (!job || !teamIds.includes(job.teamId)) throw errors.notFound('Job');
  return job;
}
