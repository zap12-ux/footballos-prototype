/**
 * Resumable chunked upload for playbook documents (CONTRACTS §15.1).
 *
 * The server's document flow is the film flow with a different first step:
 *
 *   1. sha256 in a Web Worker (optional)                      — shared with film
 *   2. `POST /teams/:teamId/playbook/documents` (JSON)        — replaces `POST /games/:id/uploads`
 *   3. `PUT /uploads/:id` with `Content-Range`, per chunk     — shared with film
 *   4. `POST /uploads/:id/complete` → `{ asset, jobs: [extract_document] }` — shared with film
 *
 * So this wraps `createUploadClient` and swaps only `media.createUpload`; hashing, chunking,
 * 409 `receivedBytes` recovery, network retry, duplicate detection and cancel are the film
 * client's own. The `gameId` slot carries the team id and is never sent: the document route
 * takes the team in the path and the unit and title in the body.
 *
 * Documents stay under one chunk in practice (the server chunk is 16 MiB), so progress jumps
 * from 0 to 100 %. Interrupted uploads are not remembered across a reload (no registry): the
 * coach chooses the file again, and the server removes the unfinished one after its 24 h TTL.
 */
import type { Api } from '../api/api';
import { playbookDocumentsApi, type CreatePlaybookDocument } from '../api/playbookDocuments';
import type { Unit } from '../api/contracts';
import type { Hasher } from '../film/sha256';
import { createUploadClient, type UploadHandle, type UploadProgress } from '../film/uploadClient';
import type { InFlightUpload, UploadRegistry } from '../film/uploadRegistry';

export interface StartDocumentUploadInput {
  teamId: string;
  file: File;
  unit: Unit;
  /** Optional display name; the server defaults it to the file name. */
  title?: string;
}

export interface DocumentUploadClientOptions {
  /** The create step; tests inject a fetch-backed one, the app uses the global `fetch`. */
  createDocument?: CreatePlaybookDocument;
  hasher?: Hasher;
  retryDelayMs?: number;
  maxNetworkRetries?: number;
}

/** Nothing is persisted: see the file comment. */
const noRegistry: UploadRegistry = {
  list: (): InFlightUpload[] => [],
  remember: () => undefined,
  forget: () => undefined,
};

const CANCELED_NOTE = 'Upload canceled. The server removes an unfinished upload after 24 hours; choose the file again to start over.';

export function createDocumentUploadClient(api: Api, options: DocumentUploadClientOptions = {}) {
  const createDocument = options.createDocument ?? playbookDocumentsApi.createDocumentUpload;
  const listeners = new Set<(progress: UploadProgress) => void>();

  return {
    start(input: StartDocumentUploadInput): UploadHandle {
      const { teamId, file, unit } = input;
      const title = input.title?.trim();
      // One inner client per upload so concurrent uploads never share progress or state.
      const inner = createUploadClient(
        {
          ...api,
          media: {
            ...api.media,
            createUpload: async (_teamId, request) => {
              const { upload, asset } = await createDocument(teamId, {
                filename: request.filename,
                byteSize: request.byteSize,
                mimeType: request.mimeType,
                unit,
                ...(request.sha256 ? { sha256: request.sha256 } : {}),
                ...(title ? { title } : {}),
              });
              return { upload, asset };
            },
          },
        },
        {
          hasher: options.hasher,
          registry: noRegistry,
          retryDelayMs: options.retryDelayMs,
          maxNetworkRetries: options.maxNetworkRetries,
          onProgress: (progress) => {
            // The film client promises a resume list that documents do not have.
            const shown = progress.phase === 'canceled' ? { ...progress, note: CANCELED_NOTE } : progress;
            listeners.forEach((listener) => listener(shown));
          },
        },
      );
      return inner.start({ gameId: teamId, file, context: { analyzedTeam: 'us', analyzedUnit: unit, perspective: 'other', teamCues: null } });
    },

    /** Subscribe to progress of every upload started through this client; returns unsubscribe. */
    onProgress(listener: (progress: UploadProgress) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type DocumentUploadClient = ReturnType<typeof createDocumentUploadClient>;
