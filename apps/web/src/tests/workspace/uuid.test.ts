import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanItemSchema } from '@footballos/contracts';
import { uuid } from '../../workspace/uuid';

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uuid()', () => {
  it('uses crypto.randomUUID where the browser has it', () => {
    vi.stubGlobal('crypto', { randomUUID: () => '11111111-1111-4111-8111-111111111111', getRandomValues: () => { throw new Error('unused'); } });
    expect(uuid()).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('falls back to a v4 id from getRandomValues on an insecure origin, where randomUUID is missing', () => {
    // A tablet on http://192.168.x.x has crypto.getRandomValues but no crypto.randomUUID.
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.map((_, i) => (i * 37 + 11) % 256) });
    const id = uuid();
    expect(id).toMatch(V4);
  });

  it('produces distinct ids that the plan-item contract accepts', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => real.getRandomValues(bytes) });
    const ids = new Set(Array.from({ length: 200 }, () => uuid()));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(V4);
      expect(PlanItemSchema.shape.id.safeParse(id).success).toBe(true);
    }
  });
});
