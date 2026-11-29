import type { ScheduleFileImportResponse } from './contracts';

/**
 * Schedule file upload (`POST /teams/:id/schedule-imports/file`): the body is the raw .xlsx, .pdf or .csv file.
 * Like `setup.ts` it goes straight to the documented route with the same error envelope the typed client reads,
 * so it does not depend on the `Api` interface. The answer is the same preview the pasted-CSV route returns,
 * plus plain-language notes on how the file was read.
 */
const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

/** Mirrors `SCHEDULE_FILE_MAX_BYTES` in `@footballos/contracts`; the server enforces the real limit. */
export const SCHEDULE_FILE_MAX_MB = 5;

export const scheduleFileApi = {
  async preview(teamId: string, seasonId: string, file: File): Promise<ScheduleFileImportResponse> {
    if (file.size > SCHEDULE_FILE_MAX_MB * 1024 * 1024) throw new Error(`That file is larger than ${SCHEDULE_FILE_MAX_MB} MB.`);
    if (file.size === 0) throw new Error('That file is empty.');
    const query = new URLSearchParams({ seasonId, filename: file.name });
    let response: Response;
    try {
      response = await fetch(`${base}/api/v1/teams/${teamId}/schedule-imports/file?${query}`, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream' },
        body: file,
      });
    } catch {
      throw new Error('The FootballOS server could not be reached. Check that it is running and try again.');
    }
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }
    if (!response.ok) throw new Error((data as { error?: { message?: string } } | undefined)?.error?.message ?? `The file could not be read (${response.status}).`);
    return data as ScheduleFileImportResponse;
  },
};
