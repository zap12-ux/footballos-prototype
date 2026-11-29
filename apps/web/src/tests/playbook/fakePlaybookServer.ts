/**
 * A fake `fetch` for the §15.1 playbook document flow, layered on the §14.1 upload fake:
 *
 *   POST /teams/:id/playbook/documents   -> 201 { document, upload, asset } (or 400 type / 409 duplicate)
 *   PUT, GET /uploads/:id, POST .../complete  (the upload fake; complete also queues `extract_document`)
 *   GET  /teams/:id/jobs                 -> the first read after `complete` says `queued`, the next one finishes the job
 *   GET  /teams/:id/playbook/documents | versions, GET /playbook/versions/:id/concepts
 *
 * What the finished job produces depends on the file name, like the real extractor does on the
 * file's content: "scan" -> pages read but nothing proposed, "corrupt" -> failed, otherwise two
 * proposed concepts in the unit's draft version. Used with `vi.stubGlobal('fetch', server.fetch)`
 * (the document create call) and `createHttpApi({ fetchImpl })` (everything else), because the
 * shared fake `Api` has no document upload.
 */
import type { Concept, MediaAsset, PlaybookDocument, PlaybookVersion, ProcessingJob, Unit } from '../../api/contracts';
import { createFakeUploadServer, type FakeUploadServer, type RecordedRequest } from '../film/fakeServer';

export type PlaybookRequest = RecordedRequest & { /** The parsed JSON body of a JSON request, else null. */ jsonBody: Record<string, unknown> | null };

export interface FakePlaybookServer {
  fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  /** Every request, in order (the upload fake's own log is not used). */
  requests: PlaybookRequest[];
  upload: FakeUploadServer;
  documents: PlaybookDocument[];
  versions: PlaybookVersion[];
  concepts: Concept[];
  jobs: ProcessingJob[];
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const envelope = (status: number, code: string, message: string, details?: Record<string, unknown>) => json(status, { error: { code, message, ...(details ? { details } : {}) } });
const ALLOWED = ['pdf', 'txt', 'md'];
const NOW = '2026-11-28T12:00:00.000Z';

export function proposedConcept(overrides: Partial<Concept> & Pick<Concept, 'id' | 'versionId' | 'name'>): Concept {
  return {
    teamId: 'team', kind: 'run', description: 'From the install document.', installed: false, sources: [], status: 'proposed', basis: 'text', note: 'Numbered play on page 2 (PDF text layer).',
    decidedBy: null, decidedAt: null, version: 1, createdAt: NOW, updatedAt: NOW, ...overrides,
  };
}

export function draftVersion(id: string, unit: Unit, label: string): PlaybookVersion {
  return { id, teamId: 'team', unit, seasonId: 'season', label, status: 'draft', approvedBy: null, approvedAt: null, supersedes: null, createdBy: 'user', createdAt: NOW };
}

export function existingDocument(id: string, unit: Unit, title: string, assetId: string, status: PlaybookDocument['status'] = 'extracted'): PlaybookDocument {
  return { id, teamId: 'team', unit, title, assetId, pageCount: 4, status, extraction: null, createdBy: 'user', createdAt: NOW, updatedAt: NOW };
}

export function createFakePlaybookServer(options: { chunkSizeBytes?: number; seed?: { documents?: PlaybookDocument[]; versions?: PlaybookVersion[]; concepts?: Concept[]; jobs?: ProcessingJob[] } } = {}): FakePlaybookServer {
  const upload = createFakeUploadServer({ chunkSizeBytes: options.chunkSizeBytes ?? 1024 * 1024 });
  const polls = new Map<string, number>();
  let counter = 0;
  const server: FakePlaybookServer = {
    requests: [],
    upload,
    documents: [...(options.seed?.documents ?? [])],
    versions: [...(options.seed?.versions ?? [])],
    concepts: [...(options.seed?.concepts ?? [])],
    jobs: [...(options.seed?.jobs ?? [])],
    fetch: async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init.method ?? 'GET').toUpperCase();
      const headers: Record<string, string> = {};
      new Headers(init.headers).forEach((v, k) => (headers[k.toLowerCase()] = v));
      const body = init.body;
      server.requests.push({
        method, url, headers, bodyBytes: body instanceof Blob ? body.size : typeof body === 'string' ? body.length : null,
        jsonBody: typeof body === 'string' && headers['content-type'] === 'application/json' ? (JSON.parse(body) as Record<string, unknown>) : null,
      });
      const [rawPath, queryString = ''] = url.replace(/^https?:\/\/[^/]+/, '').split('?');
      const query = new URLSearchParams(queryString);
      const delegate = () => upload.fetch(url, init);

      const create = /^\/api\/v1\/teams\/([^/]+)\/playbook\/documents$/.exec(rawPath);
      if (create && method === 'POST') {
        const req = JSON.parse(String(body)) as { filename: string; byteSize: number; mimeType: string; unit: Unit; title?: string; sha256?: string };
        const ext = req.filename.toLowerCase().split('.').pop() ?? '';
        if (!ALLOWED.includes(ext)) return envelope(400, 'validation_error', 'Unsupported file type; allowed: pdf, txt, md', { allowedDocumentTypes: ALLOWED });
        // The upload fake already refuses a known hash with 409 `existingAssetId`; reuse its create step.
        const made = await upload.fetch('/api/v1/games/none/uploads', { method: 'POST', body: JSON.stringify(req) });
        if (!made.ok) return made;
        const { upload: u, asset } = (await made.json()) as { upload: Record<string, unknown>; asset: MediaAsset };
        counter += 1;
        const document: PlaybookDocument = {
          id: `doc-new-${counter}`, teamId: create[1], unit: req.unit, title: req.title ?? req.filename.replace(/\.[^.]+$/, '').replace(/_/g, ' '), assetId: asset.id, pageCount: 0,
          status: 'uploaded', extraction: null, createdBy: 'user', createdAt: NOW, updatedAt: NOW,
        };
        server.documents.unshift(document);
        return json(201, { document, upload: { ...u, teamId: create[1] }, asset });
      }

      const complete = /^\/api\/v1\/uploads\/([^/]+)\/complete$/.exec(rawPath);
      if (complete && method === 'POST') {
        const res = await delegate();
        if (!res.ok) {
          // A duplicate found at complete discards the upload, its placeholder asset and the document row.
          const placeholder = upload.uploads.get(complete[1])?.assetId;
          const refused = (await res.clone().json()) as { error?: { details?: { existingAssetId?: string } } };
          if (res.status === 409 && refused.error?.details?.existingAssetId && placeholder) server.documents = server.documents.filter((d) => d.assetId !== placeholder);
          return res;
        }
        const { asset } = (await res.json()) as { asset: MediaAsset };
        const doc = server.documents.find((d) => d.assetId === asset.id);
        if (!doc) return res;
        doc.status = 'extracting';
        const job: ProcessingJob = {
          id: `job-extract-${doc.id}`, teamId: doc.teamId, assetId: asset.id, kind: 'extract_document', status: 'queued', progress: { done: 0, total: null, message: 'Waiting for a worker' }, attempt: 0, maxAttempts: 3,
          leaseExpiresAt: null, workerId: null, idempotencyKey: 'a'.repeat(64), configVersion: 'doc-0.1', error: null, requestedBy: 'user', createdAt: NOW, startedAt: null, finishedAt: null, canceledAt: null,
        };
        server.jobs.push(job);
        polls.set(job.id, 0);
        return json(200, { asset: { ...asset, status: 'uploaded' }, jobs: [job] });
      }
      if (/^\/api\/v1\/uploads\/[^/]+$/.test(rawPath)) return delegate();

      const jobs = /^\/api\/v1\/teams\/([^/]+)\/jobs$/.exec(rawPath);
      if (jobs && method === 'GET') {
        for (const job of server.jobs) {
          const seen = polls.get(job.id);
          if (seen === undefined) continue;
          if (seen >= 1 && job.status === 'queued') finish(server, job);
          polls.set(job.id, seen + 1);
        }
        return json(200, { items: server.jobs.filter((j) => j.teamId === jobs[1] && (!query.get('assetId') || j.assetId === query.get('assetId'))), nextCursor: null });
      }

      const docs = /^\/api\/v1\/teams\/([^/]+)\/playbook\/documents$/.exec(rawPath);
      if (docs && method === 'GET') return json(200, { items: server.documents.filter((d) => !query.get('unit') || d.unit === query.get('unit')), nextCursor: null });
      const versions = /^\/api\/v1\/teams\/([^/]+)\/playbook\/versions$/.exec(rawPath);
      if (versions && method === 'GET') return json(200, { items: server.versions.filter((v) => !query.get('unit') || v.unit === query.get('unit')), nextCursor: null });
      const concepts = /^\/api\/v1\/playbook\/versions\/([^/]+)\/concepts$/.exec(rawPath);
      if (concepts && method === 'GET') return json(200, { items: server.concepts.filter((c) => c.versionId === concepts[1]), nextCursor: null });
      return envelope(404, 'not_found', `No route for ${method} ${rawPath}`);
    },
  };
  return server;
}

function finish(server: FakePlaybookServer, job: ProcessingJob) {
  const doc = server.documents.find((d) => d.assetId === job.assetId)!;
  const name = doc.title.toLowerCase();
  const finishedAt = NOW;
  if (name.includes('corrupt')) {
    Object.assign(job, { status: 'failed', attempt: 1, finishedAt, error: { code: 'invalid_document', message: 'The PDF could not be read.', retryable: false }, progress: { done: 0, total: null, message: 'Failed' } });
    Object.assign(doc, { status: 'failed', extraction: { basis: 'none', note: 'invalid_document: The PDF could not be read.', warnings: [], conceptsProposed: 0, termsProposed: 0, pagesWithoutText: 0 } });
    return;
  }
  if (name.includes('flaky')) {
    Object.assign(job, { status: 'failed', attempt: 1, finishedAt, error: { code: 'worker_interrupted', message: 'The extraction worker stopped before it finished.', retryable: true }, progress: { done: 0, total: null, message: 'Failed' } });
    Object.assign(doc, { status: 'failed', extraction: { basis: 'none', note: 'Extraction failed: worker_interrupted: The extraction worker stopped before it finished.', warnings: [], conceptsProposed: 0, termsProposed: 0, pagesWithoutText: 0 } });
    return;
  }
  Object.assign(job, { status: 'succeeded', attempt: 1, finishedAt, progress: { done: 1, total: 1, message: 'Done' } });
  if (name.includes('scan')) {
    Object.assign(doc, {
      status: 'extracted', pageCount: 1,
      extraction: { basis: 'none', note: '1 page read; nothing proposed.', warnings: ['Page 1 has no text layer; OCR is off.'], conceptsProposed: 0, termsProposed: 0, pagesWithoutText: 1 },
    });
    return;
  }
  let version = server.versions.find((v) => v.unit === doc.unit && v.status === 'draft');
  if (!version) {
    version = draftVersion(`ver-new-${doc.id}`, doc.unit, `Draft from ${doc.title}`);
    server.versions.unshift(version);
  }
  server.concepts.push(
    proposedConcept({ id: `c-${doc.id}-1`, versionId: version.id, name: 'Inside Zone Right', sources: [{ documentId: doc.id, pageNumber: 1, bbox: null, excerpt: '1. Inside Zone Right' }] }),
    proposedConcept({ id: `c-${doc.id}-2`, versionId: version.id, name: 'Four Verticals', kind: 'pass', sources: [{ documentId: doc.id, pageNumber: 2, bbox: null, excerpt: '6. Four Verticals' }] }),
  );
  Object.assign(doc, {
    status: 'review', pageCount: 3,
    extraction: { basis: 'text', note: '2 concepts proposed from 3 pages.', warnings: [], conceptsProposed: 2, termsProposed: 1, pagesWithoutText: 0 },
  });
}
