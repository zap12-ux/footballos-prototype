import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { renderApp, stubMatchMedia, stubMediaPlayback } from './harness';

/** axe-core plus three structural checks on the pages the first sweep did not cover (contrast is off: jsdom has no layout). */
const PAGES = [
  ['/app/schedule', 'schedule'],
  ['/app/plans', 'plans'],
  ['/app/playbook', 'playbook'],
  ['/app/personnel', 'personnel'],
  ['/app/staff', 'staff'],
  ['/app/settings', 'settings'],
  ['/app/film?game=game-w10', 'film list'],
  ['/app/film/asset-westmoor-1?game=game-w10', 'asset view'],
  ['/app/scouting?unit=offense&game=game-w10', 'scouting'],
] as const;

describe('accessibility sweep: remaining pages', () => {
  let media: ReturnType<typeof stubMediaPlayback>;
  beforeEach(() => {
    media = stubMediaPlayback();
  });
  afterEach(() => {
    media.play.mockRestore();
    media.pause.mockRestore();
  });

  for (const [path, name] of PAGES) {
    it(`${name}: no axe violations, headings in order, scrollable tables reachable by keyboard`, async () => {
      const { container } = renderApp(path, { signedInAs: 'user-head' });
      await screen.findByRole('heading', { level: 1 });
      await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull(), { timeout: 4000 }).catch(() => undefined);
      const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, 'label-content-name-mismatch': { enabled: true } }, preload: false });
      const summary = results.violations.map((v) => `${v.id}: ${v.help} — ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
      expect(summary).toEqual([]);
      const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
      for (let i = 1; i < levels.length; i += 1) expect(levels[i]! - levels[i - 1]!, `heading jump in ${name}: ${levels.join(',')}`).toBeLessThanOrEqual(1);
      for (const scroller of container.querySelectorAll('.table-scroll')) {
        expect(scroller.getAttribute('tabindex'), 'scroll region needs tabindex=0').toBe('0');
        expect(scroller.getAttribute('role')).toBe('region');
        expect(scroller.getAttribute('aria-label') ?? scroller.getAttribute('aria-labelledby')).toBeTruthy();
      }
    }, 60000);
  }

  it('Escape closes the open mobile menu and returns focus to its toggle', async () => {
    const restore = stubMatchMedia(true);
    try {
      const user = userEvent.setup();
      renderApp('/app/staff', { signedInAs: 'user-head' });
      const toggle = await screen.findByRole('button', { name: 'Menu' });
      await user.click(toggle);
      expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard('{Escape}');
      const closed = await screen.findByRole('button', { name: 'Menu' });
      expect(closed).toHaveAttribute('aria-expanded', 'false');
      expect(closed).toHaveFocus();
    } finally {
      restore();
    }
  });
});
