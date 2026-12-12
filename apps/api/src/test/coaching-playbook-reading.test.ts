import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { runWorkerUntilIdle } from '../jobs/worker.js';
import { playbookPages } from '../db/schema.js';
import { getDocument, persistExtraction, type ExtractionJobResult } from '../services/playbook.js';
import { ProviderUnavailableError } from '@footballos/ai';
import { proposeFromPages, type PageLabeler } from '../libs/index.js';
import { makeTestApp, seedTeamWithStaff, type TestApp } from './helpers.js';
import { uploadDocument } from './coaching-helpers.js';

// The image-only fixture, as the extractor reports it with OCR off.
const SCAN = fs.readFileSync(path.resolve(__dirname, '../../../../fixtures/documents/demo-scan.pdf'));
let t: TestApp;
let f: Awaited<ReturnType<typeof seedTeamWithStaff>>;
beforeAll(async () => {
  t = makeTestApp();
  f = await seedTeamWithStaff(t, 'Reading (demo)');
});
afterAll(() => t.close());

function stubLabeler(reasons: (string | null)[]): PageLabeler & { calls: number } {
  const l = {
    provider: 'ollama' as const,
    calls: 0,
    isAvailable: () => true,
    async labelPage(input: { pageNumber: number }) {
      const reason = reasons[l.calls++] ?? null;
      if (reason) throw new ProviderUnavailableError({ provider: 'ollama', reason: reason as never, retryable: false, message: 'raw http://10.0.0.5:11434 text' });
      return {
        abstained: false, rationale: 'ok', concepts: [{ name: `Concept p${input.pageNumber}`, kind: 'run', description: '', confidence: 'high' }], terms: [],
        provenance: { id: crypto.randomUUID(), provider: 'ollama', model: 'qwen3-vl:8b-instruct', modelRevision: null, promptId: 'playbook-page.v1', promptHash: 'a'.repeat(64), preprocessing: { samplingFps: null, frameCount: 1, clipSec: null, resolution: '1x1' }, inspected: { fromSec: 0, toSec: 0, frameTimestampsSec: [] }, analysisVersion: '0.1.0', inputTokens: 1, outputTokens: 1, costUsd: 0, latencyMs: 1, requestedAt: '2026-10-25T15:00:00.000Z', completedAt: '2026-10-25T15:00:01.000Z' },
      };
    },
  };
  return l as unknown as PageLabeler & { calls: number };
}

async function runWith(title: string, reasons: (string | null)[] | 'down' | null, opts: { textOnly?: boolean } = {}) {
  const up = await uploadDocument(t, f.oc.cookie, f.team.id, `${title}.pdf`, Buffer.concat([SCAN, Buffer.from(`\n% ${title}\n`)]), 'offense', { title });
  const docId = up.create.body.document.id as string;
  await runWorkerUntilIdle(t.ctx);
  const rows = t.ctx.db.select().from(playbookPages).where(eq(playbookPages.documentId, docId)).all();
  // The fixture is an image-only scan: model it as the extractor reports it with OCR off (no text, textSource none),
  // over three pages so a failure on one leaves others read.
  const count = Math.max(rows.length, 3);
  // `textOnly`: OCR read every page, so no page needs the model (the outage must still be named).
  const pages = Array.from({ length: count }, (_, i) => (opts.textOnly
    ? { pageNumber: i + 1, text: 'Play 1 Power Right', textSource: 'ocr' as const, imagePath: null, width: null, height: null, ocrConfidence: 0.95 }
    : { pageNumber: i + 1, text: null, textSource: 'none' as const, imagePath: null, width: null, height: null, ocrConfidence: null }));
  const extractor = opts.textOnly ? [] : pages.map((p) => `Page ${p.pageNumber} has no text layer; OCR is off.`);
  const proposals = await proposeFromPages(pages, reasons === 'down' ? { modelUnavailable: 'unreachable: Ollama is not reachable' } : { labeler: stubLabeler(reasons ?? []), loadImage: async () => ({ base64: 'eA==', mediaType: 'image/png', width: 1, height: 1 }) });
  const modelUnavailable = reasons === 'down' ? 'unreachable: Ollama is not reachable' : null;
  const result = { extraction: { pageCount: pages.length, pages, warnings: extractor }, proposals, modelUnavailable } as unknown as ExtractionJobResult;
  t.ctx.db.transaction((tx) => persistExtraction(t.ctx, tx, { id: 'job-x', input: { documentId: docId } } as never, result));
  return { x: getDocument(t.ctx, docId)!.extraction!, n: pages.length };
}

describe('extraction summary for image-only pages', () => {
  it('model unavailable: every stale warning stays and every page counts as unread', async () => {
    const { x, n } = await runWith('down', 'down');
    expect(x.warnings[0]).toMatch(/The AI model was unavailable \(unreachable: Ollama is not reachable\), so no page was read by a model/);
    expect(x.warnings.slice(1)).toEqual(Array.from({ length: n }, (_, i) => `Page ${i + 1} has no text layer; OCR is off.`));
    expect(x.pagesWithoutText).toBe(n);
  });

  it('model unavailable but text carried every page: the outage is still named, and no page counts as unread', async () => {
    const { x } = await runWith('down-text', 'down', { textOnly: true });
    expect(x.warnings).toHaveLength(1);
    expect(x.warnings[0]).toMatch(/The AI model was unavailable/);
    expect(x.pagesWithoutText).toBe(0);
  });

  it('model read every page: no stale warning, pagesWithoutText 0', async () => {
    const { x } = await runWith('read', null);
    expect(x.warnings).toEqual([]);
    expect(x.pagesWithoutText).toBe(0);
    expect(x.basis).toBe('model');
  });

  it('model failed on one page: that page is named, only it stays unread', async () => {
    const { x, n } = await runWith('failed', ['truncated_output']);
    expect(n).toBeGreaterThan(1);
    expect(x.warnings).toContain('Page 1: the model could not read this page (its answer was cut off at the token limit), so nothing was proposed from it.');
    expect(x.warnings).toContain('Page 1 has no text layer; OCR is off.');
    expect(x.warnings.filter((w) => /has no text layer/.test(w))).toHaveLength(1);
    expect(x.warnings.join(' ')).not.toContain('10.0.0.5');
    expect(x.pagesWithoutText).toBe(1);
  });

  it('reasoning-only stops the model step: one warning and the pages never attempted', async () => {
    const { x, n } = await runWith('reasoning', ['model_reasoning_only']);
    expect(x.warnings).toContain('The model returned reasoning text and no answer, so the model step was stopped. Use an instruct model (for example qwen3-vl:8b-instruct).');
    expect(x.warnings).toContain(n - 1 === 1 ? '1 page was not attempted.' : `${n - 1} pages were not attempted.`);
    expect(x.pagesWithoutText).toBe(n);
  });
});
