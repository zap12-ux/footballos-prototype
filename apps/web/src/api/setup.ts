/**
 * First-run setup calls: authenticator enrolment, seasons and opponents.
 * They go straight to the documented routes (`/auth/mfa/setup`, `/auth/mfa/verify`, `POST /teams/:id/seasons`,
 * `POST /teams/:id/opponents`) with the same error envelope the typed client reads, so this file does not
 * depend on the `Api` interface.
 */
const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

async function post<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base}/api/v1${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('The FootballOS server could not be reached. Check that it is running and try again.');
  }
  const text = await response.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!response.ok) throw new Error(data?.error?.message ?? `Request failed (${response.status}).`);
  return data as T;
}

export const setupApi = {
  mfaSetup: () => post<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup'),
  mfaVerify: (code: string) => post<{ mfaVerified: true; recoveryCodes?: string[] }>('/auth/mfa/verify', { code }),
  createSeason: (teamId: string, input: { label: string; startsOn: string; endsOn: string; isCurrent: boolean }) => post(`/teams/${teamId}/seasons`, input),
  createOpponent: (teamId: string, input: { name: string; shortName?: string }) => post(`/teams/${teamId}/opponents`, { notes: '', ...input }),
};
