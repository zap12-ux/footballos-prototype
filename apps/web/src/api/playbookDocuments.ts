/**
 * Playbook document intake: `POST /teams/:teamId/playbook/documents` (CONTRACTS §15.1).
 *
 * The route is team-level (a document has no game), takes JSON rather than a file, and answers
 * `201 { document, upload, asset }`. The bytes then travel through the same `PUT /uploads/:id`
 * and `POST /uploads/:id/complete` as film, which the typed `Api` already covers.
 *
 * Kept outside `Api` / `http.ts` on purpose: it reads the same error envelope and turns it into
 * the same `ApiError`, so the duplicate (`409 existingAssetId`), refusal (`400
 * allowedDocumentTypes`, `413 maxUploadBytes`) and network (`provider_unavailable`, retryable)
 * cases stay distinguishable. Tests inject `fetchImpl`; production uses the global `fetch`,
 * looked up at call time.
 */
import { ApiError } from './api';
import type { CreateDocumentUploadRequest, ErrorEnvelope, MediaAsset, PlaybookDocument, Upload } from './contracts';

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type CreateDocumentUploadInput = CreateDocumentUploadRequest;

export interface CreateDocumentUploadResult {
  document: PlaybookDocument;
  upload: Upload;
  asset: MediaAsset;
}

export type CreatePlaybookDocument = (teamId: string, input: CreateDocumentUploadInput) => Promise<CreateDocumentUploadResult>;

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

export function createPlaybookDocumentsApi(options: { baseUrl?: string; fetchImpl?: FetchLike } = {}): { createDocumentUpload: CreatePlaybookDocument } {
  const base = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
  return {
    async createDocumentUpload(teamId, input) {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/api/v1/teams/${encodeURIComponent(teamId)}/playbook/documents`, {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
        });
      } catch (error) {
        throw new ApiError('provider_unavailable', UNREACHABLE, 503, { retryable: true, cause: error instanceof Error ? error.message : String(error) });
      }
      if (!response.ok) throw await toApiError(response);
      try {
        return (await response.json()) as CreateDocumentUploadResult;
      } catch {
        throw new ApiError('internal', 'The server sent an answer this page could not read.', response.status);
      }
    },
  };
}

/** The app's instance: same origin (or `VITE_API_BASE_URL`), cookie session. */
export const playbookDocumentsApi = createPlaybookDocumentsApi({ baseUrl: import.meta.env.VITE_API_BASE_URL });
