import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, stubMediaPlayback } from '../shell/harness';

// WCAG 2.5.3 Label in Name (axe `label-content-name-mismatch`): the accessible name of each label
// cell button must contain its visible text, contiguous and in order. jsdom axe does not reproduce
// this rule, so the check is explicit.
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

describe('flow: label cell accessible names', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  it('every label cell button name contains its visible text (glyph excluded)', async () => {
    const { container } = renderApp('/app/film/asset-westmoor-1?game=game-w10', { signedInAs: 'user-head' });
    await screen.findByRole('heading', { level: 3, name: /^Labels \(384\)/ });
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.cell-btn'));
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      const clone = b.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
      // axe reads the raw text content (no spaces are invented between elements), so do the same.
      const visible = norm(clone.textContent ?? '');
      const name = norm(b.getAttribute('aria-label') ?? '');
      expect(visible.length).toBeGreaterThan(0);
      expect(name, b.getAttribute('aria-label') ?? '').toContain(visible);
    }
  });
});
