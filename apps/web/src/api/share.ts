/**
 * Plan sharing client (HC-02): create, list and revoke share links for an approved plan version.
 * Plain fetch with the cookie session; failures become the shared `ApiError` from the §2 envelope.
 */
import { ApiError } from './api';
import type { CreateShareLinkRequest, CreateShareLinkResponse, ErrorEnvelope, ShareLink, SharedPlanResponse } from './contracts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ShareApiOptions {
  /** Origin or path prefix in front of `/api/v1`; empty (default) means same origin. */
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

export interface ShareApi {
  create(versionId: string, expiresInHours: number, label?: string): Promise<CreateShareLinkResponse>;
  list(versionId: string): Promise<ShareLink[]>;
  revoke(linkId: string): Promise<void>;
  /** Signed-out read of an approved plan by share token; no cookies are sent. */
  getShared(token: string): Promise<SharedPlanResponse>;
}

const UNREACHABLE = 'The server could not be reached. Check your connection and try again.';

async function toApiError(response: Response): Promise<ApiError> {
  let envelope: Partial<ErrorEnvelope> | null = null;
  try {
    const text = await response.text();
    envelope = text ? (JSON.parse(text) as Partial<ErrorEnvelope>) : null;
  } catch {
    envelope = null;
  }
  const error = envelope?.error;
  return new ApiError(error?.code ?? 'internal', error?.message ?? `Request failed (${response.status}).`, response.status, error?.details ?? {});
}

export function createShareApi(options: ShareApiOptions = {}): ShareApi {
  const base = `${options.baseUrl ?? ''}/api/v1`;
  async function send(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, credentials: RequestCredentials = 'include'): Promise<Response> {
    const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        credentials,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('internal', UNREACHABLE, 0);
    }
    if (!response.ok) throw await toApiError(response);
    return response;
  }
  return {
    async getShared(token) {
      const r = await send('GET', `/shared/${encodeURIComponent(token)}`, undefined, 'omit');
      return (await r.json()) as SharedPlanResponse;
    },
    async create(versionId, expiresInHours, label) {
      const payload: CreateShareLinkRequest = label ? { expiresInHours, label } : { expiresInHours };
      const r = await send('POST', `/plan-versions/${encodeURIComponent(versionId)}/share`, payload);
      return (await r.json()) as CreateShareLinkResponse;
    },
    async list(versionId) {
      const r = await send('GET', `/plan-versions/${encodeURIComponent(versionId)}/share-links`);
      return ((await r.json()) as { items: ShareLink[] }).items;
    },
    async revoke(linkId) {
      await send('DELETE', `/share-links/${encodeURIComponent(linkId)}`);
    },
  };
}
