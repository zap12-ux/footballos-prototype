/**
 * Playbook document delete (HC-06): head coach only, recorded in the audit log by the server.
 * Plain fetch with the cookie session; failures become the shared `ApiError` from the §2 envelope.
 */
import { ApiError } from './api';
import type { ErrorEnvelope } from './contracts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface DocumentsApi {
  /** Deletes the document, its source file and its page images. Resolves on 204. */
  deleteDocument(documentId: string): Promise<void>;
  /** Queues extraction again (202). Replaces only proposals nobody has decided yet. */
  reExtract(documentId: string): Promise<void>;
}

export const UNREACHABLE = 'The server could not be reached. Check your connection and try again.';

export function createDocumentsApi(options: { baseUrl?: string; fetchImpl?: FetchLike } = {}): DocumentsApi {
  const base = `${(options.baseUrl ?? '').replace(/\/+$/, '')}/api/v1`;
  async function send(path: string, method: string): Promise<void> {
    const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    let response: Response;
    try {
      response = await doFetch(`${base}/playbook/documents/${path}`, { method, credentials: 'include' });
    } catch {
      throw new ApiError('internal', UNREACHABLE, 0);
    }
    if (response.ok) return;
    let envelope: Partial<ErrorEnvelope> | null = null;
    try {
      const text = await response.text();
      envelope = text ? (JSON.parse(text) as Partial<ErrorEnvelope>) : null;
    } catch {
      envelope = null;
    }
    const error = envelope?.error;
    throw new ApiError(error?.code ?? 'internal', error?.message ?? `Request failed (${response.status}).`, response.status, error?.details ?? {});
  }
  return {
    deleteDocument: (documentId) => send(encodeURIComponent(documentId), 'DELETE'),
    reExtract: (documentId) => send(`${encodeURIComponent(documentId)}/re-extract`, 'POST'),
  };
}

export const documentsApi = createDocumentsApi({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '' });
