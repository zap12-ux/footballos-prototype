/**
 * Playbook glossary terms (backlog 18): list, decide and edit the terms proposed by extraction.
 * Plain fetch with the cookie session; failures become the shared `ApiError` from the §2 envelope.
 */
import { ApiError } from './api';
import type { ErrorEnvelope, ExtractionStatus, Term } from './contracts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TermsApiOptions {
  /** Origin or path prefix in front of `/api/v1`; empty (default) means same origin. */
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

export interface TermsApi {
  list(versionId: string): Promise<Term[]>;
  /** Approve or reject a term; `expectedVersion` is the term's current `version` (optimistic lock). */
  decide(term: Pick<Term, 'id' | 'version'>, status: Exclude<ExtractionStatus, 'proposed'>): Promise<Term>;
  /** Edit the wording (PatchTermRequest allows `term` and `definition`). */
  edit(term: Pick<Term, 'id' | 'version'>, fields: { term?: string; definition?: string }): Promise<Term>;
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

export function createTermsApi(options: TermsApiOptions = {}): TermsApi {
  const base = `${(options.baseUrl ?? '').replace(/\/+$/, '')}/api/v1`;
  async function send(method: 'GET' | 'PATCH', path: string, body?: unknown): Promise<Response> {
    const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        credentials: 'include',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError('internal', UNREACHABLE, 0);
    }
    if (!response.ok) throw await toApiError(response);
    return response;
  }
  const patch = async (termId: string, body: unknown) => ((await (await send('PATCH', `/terms/${encodeURIComponent(termId)}`, body)).json()) as { term: Term }).term;
  return {
    async list(versionId) {
      const r = await send('GET', `/playbook/versions/${encodeURIComponent(versionId)}/terms`);
      return ((await r.json()) as { items: Term[] }).items;
    },
    decide: (term, status) => patch(term.id, { expectedVersion: term.version, status }),
    edit: (term, fields) => patch(term.id, { expectedVersion: term.version, ...fields }),
  };
}

export const termsApi: TermsApi = createTermsApi({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '' });
