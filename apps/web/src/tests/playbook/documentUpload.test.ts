import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/api';
import { createHttpApi } from '../../api/http';
import { createPlaybookDocumentsApi } from '../../api/playbookDocuments';
import type { Hasher } from '../../film/sha256';
import type { UploadProgress } from '../../film/uploadClient';
import { createDocumentUploadClient } from '../../playbook/documentUploadClient';
import { describeUploadError } from '../../components/playbook/DocumentUpload';
import { makeFile } from '../film/fakeServer';
import { createFakePlaybookServer, existingDocument } from './fakePlaybookServer';

const hashOf: Hasher = async (file) => ({ sha256: `client-hash-${file.size}`.padEnd(64, '0'), skipped: false });
const noHash: Hasher = async () => ({ sha256: null, skipped: true, reason: 'test: hashing skipped' });

function setup(options: { chunkSizeBytes?: number; hasher?: Hasher } = {}) {
  const server = createFakePlaybookServer({ chunkSizeBytes: options.chunkSizeBytes });
  const api = createHttpApi({ fetchImpl: server.fetch });
  const documents = createPlaybookDocumentsApi({ fetchImpl: server.fetch });
  const progress: UploadProgress[] = [];
  const client = createDocumentUploadClient(api, { createDocument: documents.createDocumentUpload, hasher: options.hasher ?? noHash, retryDelayMs: 1 });
  client.onProgress((p) => progress.push(p));
  return { server, api, client, progress, documents };
}

describe('createDocumentUpload (POST /teams/:teamId/playbook/documents)', () => {
  it('posts the JSON request with the session cookie and returns { document, upload, asset }', async () => {
    const { server, documents } = setup();
    const result = await documents.createDocumentUpload('team-1', { filename: 'Install.pdf', byteSize: 10, mimeType: 'application/pdf', unit: 'offense', title: 'Spring install' });
    expect(result.document).toMatchObject({ unit: 'offense', title: 'Spring install', status: 'uploaded' });
    expect(result.upload.totalBytes).toBe(10);
    expect(result.asset.id).toBe(result.upload.assetId);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({ method: 'POST', url: '/api/v1/teams/team-1/playbook/documents' });
    expect(server.requests[0].headers['content-type']).toBe('application/json');
  });

  it('keeps the error envelope: code, status and details survive as an ApiError', async () => {
    const { documents } = setup();
    const refused = await documents.createDocumentUpload('team-1', { filename: 'Install.docx', byteSize: 10, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', unit: 'offense' }).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ code: 'validation_error', status: 400, details: { allowedDocumentTypes: ['pdf', 'txt', 'md'] } });
    expect(describeUploadError(refused)).toBe('That file type is not accepted. This server takes PDF, TXT, MD documents.');
  });

  it('reports an unreachable server as a retryable provider_unavailable', async () => {
    const documents = createPlaybookDocumentsApi({
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    const error = await documents.createDocumentUpload('team-1', { filename: 'a.pdf', byteSize: 1, mimeType: 'application/pdf', unit: 'offense' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'provider_unavailable', status: 503, details: { retryable: true } });
  });

  it('survives a non-JSON failure body', async () => {
    const documents = createPlaybookDocumentsApi({ fetchImpl: async () => new Response('<html>bad gateway</html>', { status: 502 }) });
    const error = await documents.createDocumentUpload('team-1', { filename: 'a.pdf', byteSize: 1, mimeType: 'application/pdf', unit: 'offense' }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'internal', status: 502, message: 'Request failed (502).' });
  });

  it('turns the server size limit into a sentence with the limit in it', () => {
    const tooLarge = new ApiError('payload_too_large', 'File is larger than the 104857600 byte limit', 413, { maxUploadBytes: 104857600 });
    expect(describeUploadError(tooLarge)).toBe('That file is larger than the 100 MB the server accepts for playbook documents.');
  });
});

describe('document upload client against the fake document routes', () => {
  it('runs create (team route, no game, no film context), PUT with Content-Range, then complete', async () => {
    const { server, client, progress } = setup({ chunkSizeBytes: 1000, hasher: hashOf });
    const file = makeFile(2500, 'Base_install.pdf');
    const outcome = await client.start({ teamId: 'team-1', file, unit: 'defense', title: '  Base install  ' }).result;
    expect(outcome.kind).toBe('completed');
    if (outcome.kind !== 'completed') return;
    expect(outcome.jobs.map((j) => j.kind)).toEqual(['extract_document']);

    const sequence = server.requests.map((r) => `${r.method} ${r.url.replace(/up-\d+/, 'up-N')}`);
    expect(sequence).toEqual([
      'POST /api/v1/teams/team-1/playbook/documents',
      'PUT /api/v1/uploads/up-N',
      'PUT /api/v1/uploads/up-N',
      'PUT /api/v1/uploads/up-N',
      'POST /api/v1/uploads/up-N/complete',
    ]);
    expect(server.requests.some((r) => r.url.includes('/games/'))).toBe(false);
    const create = server.requests[0].jsonBody;
    expect(create).toEqual({ filename: 'Base_install.pdf', byteSize: 2500, mimeType: 'video/mp4', unit: 'defense', sha256: expect.stringMatching(/^client-hash-2500/), title: 'Base install' });
    expect(create).not.toHaveProperty('context');
    expect(server.requests.filter((r) => r.method === 'PUT').map((r) => r.headers['content-range'])).toEqual(['bytes 0-999/2500', 'bytes 1000-1999/2500', 'bytes 2000-2499/2500']);
    expect(progress.map((p) => p.phase)).toEqual(['hashing', 'creating', 'uploading', 'uploading', 'uploading', 'uploading', 'completing', 'done']);
    expect(server.documents[0]).toMatchObject({ status: 'extracting', unit: 'defense', title: 'Base install' });
  });

  it('omits sha256 and title when the hash is skipped and no title is typed', async () => {
    const { server, client } = setup();
    const outcome = await client.start({ teamId: 'team-1', file: makeFile(100, 'plays.txt'), unit: 'offense' }).result;
    expect(outcome.kind).toBe('completed');
    const create = server.requests[0].jsonBody;
    expect(create).not.toHaveProperty('sha256');
    expect(create).not.toHaveProperty('title');
  });

  it('reports a duplicate hash before any byte moves, with the existing asset id', async () => {
    const { server, client, progress } = setup({ hasher: hashOf });
    server.documents.push(existingDocument('doc-1', 'offense', 'Base install', 'asset-existing'));
    server.upload.knownHashes.set(`client-hash-100`.padEnd(64, '0'), 'asset-existing');
    const outcome = await client.start({ teamId: 'team-1', file: makeFile(100, 'plays.pdf'), unit: 'offense' }).result;
    expect(outcome).toMatchObject({ kind: 'duplicate', existingAssetId: 'asset-existing' });
    expect(server.requests.filter((r) => r.method === 'PUT')).toHaveLength(0);
    expect(progress.at(-1)?.phase).toBe('duplicate');
  });

  it('refuses a type the server does not take and keeps the server message', async () => {
    const { server, client, progress } = setup();
    const outcome = await client.start({ teamId: 'team-1', file: makeFile(100, 'plays.docx'), unit: 'offense' }).result;
    expect(outcome.kind).toBe('error');
    expect(progress.at(-1)).toMatchObject({ phase: 'error', note: 'Unsupported file type; allowed: pdf, txt, md' });
    expect(server.requests).toHaveLength(1);
    expect(server.documents).toHaveLength(0);
  });

  it('cancel stops before any chunk is sent and does not promise a resume list', async () => {
    const server = createFakePlaybookServer();
    const api = createHttpApi({ fetchImpl: server.fetch });
    const documents = createPlaybookDocumentsApi({ fetchImpl: server.fetch });
    const slowHash: Hasher = () => new Promise((resolve) => setTimeout(() => resolve({ sha256: null, skipped: true, reason: 'test' }), 20));
    const client = createDocumentUploadClient(api, { createDocument: documents.createDocumentUpload, hasher: slowHash });
    const progress: UploadProgress[] = [];
    client.onProgress((p) => progress.push(p));
    const handle = client.start({ teamId: 'team-1', file: makeFile(100, 'plays.pdf'), unit: 'offense' });
    handle.cancel();
    const outcome = await handle.result;
    expect(outcome.kind).toBe('canceled');
    expect(server.requests.filter((r) => r.method === 'PUT')).toHaveLength(0);
    const last = progress.at(-1);
    expect(last?.phase).toBe('canceled');
    expect(last?.note).toMatch(/removes an unfinished upload after 24 hours/);
    expect(last?.note).not.toMatch(/resume/i);
  });

  it('uses one inner client per upload, so two uploads report their own results', async () => {
    const { client } = setup();
    const [a, b] = await Promise.all([
      client.start({ teamId: 'team-1', file: makeFile(50, 'a.pdf'), unit: 'offense' }).result,
      client.start({ teamId: 'team-1', file: makeFile(60, 'b.pdf'), unit: 'defense' }).result,
    ]);
    expect([a.kind, b.kind]).toEqual(['completed', 'completed']);
  });
});
