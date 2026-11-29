import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router';
import { renderApp } from '../shell/harness';
import { FindingCard, reviewMixNote } from '../../pages/ScoutingPage';
import type { ScoutingFinding } from '../../api/contracts';

const OFFENSE = '/app/scouting?unit=offense&game=game-w10';
const DEFENSE = '/app/scouting?unit=defense&game=game-w10';
const MIXED = 'Mixed: 6 of 11 snaps are coach-reviewed; 5 are model proposals not yet reviewed.';

async function includeUnreviewed(user: ReturnType<typeof userEvent.setup>) {
  await screen.findAllByTestId('finding-count');
  await user.click(screen.getByRole('radio', { name: /Include unreviewed/ }));
  await screen.findByText(/includes unreviewed model labels/);
}

function cardOf(text: RegExp) {
  return screen.getByText(text).closest('article') as HTMLElement;
}

describe('scouting: reviewed versus model-proposed snaps (HC-04)', () => {
  it('warns on a mixed finding with the exact numbers and leaves the count alone', async () => {
    const user = userEvent.setup();
    renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await includeUnreviewed(user);
    const card = cardOf(/second down with 3 yards or fewer/);
    expect(within(card).getByTestId('review-mix').textContent).toBe(MIXED);
    expect(within(card).getByTestId('finding-count').textContent).toContain('9 of 11');
  });

  it('adds nothing for a finding that has no reviewedCount (older stored data)', async () => {
    const user = userEvent.setup();
    renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await includeUnreviewed(user);
    const card = cardOf(/screens on third and long/);
    expect(within(card).queryByTestId('review-mix')).toBeNull();
    expect(screen.getAllByTestId('review-mix')).toHaveLength(1);
  });

  it('says model proposals only when none is reviewed', async () => {
    const user = userEvent.setup();
    renderApp(DEFENSE, { signedInAs: 'user-oc' });
    await includeUnreviewed(user);
    const card = cardOf(/fifth rusher on third and 7/);
    expect(within(card).getByTestId('review-mix').textContent).toBe('Model proposals only: none of these 13 snaps is coach-reviewed.');
  });

  it('shows nothing in Reviewed labels only mode', async () => {
    renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await screen.findAllByTestId('finding-count');
    expect(screen.queryByTestId('review-mix')).toBeNull();
  });

  it('shows nothing when every counted snap is reviewed', () => {
    expect(reviewMixNote({ reviewBasis: 'includes_inferred', reviewedCount: 11, denominator: 11 })).toBeNull();
    expect(reviewMixNote({ reviewBasis: 'includes_inferred', reviewedCount: undefined, denominator: 11 })).toBeNull();
    expect(reviewMixNote({ reviewBasis: 'reviewed_only', reviewedCount: 3, denominator: 11 })).toBeNull();
    expect(reviewMixNote({ reviewBasis: 'includes_inferred', reviewedCount: 0, denominator: 0 })).toBeNull();
  });

  it('renders no extra line for an all-reviewed card', () => {
    const f = { id: 'x', kind: 'formation_frequency', reviewBasis: 'includes_inferred', statement: 'All reviewed.', numerator: 4, denominator: 4, percent: 100, sampleSize: 4, reviewedCount: 4, excludedReason: {}, supportingEvidence: [], contraryEvidence: [], gameIds: [], computedAt: '2026-10-24T09:00:00.000Z', computeVersion: 'v' } as unknown as ScoutingFinding;
    render(
      <MemoryRouter>
        <FindingCard finding={f} href={(p) => p} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('review-mix')).toBeNull();
  });

  it('has no axe violations (colour contrast off) with the warning showing, and headings stay in order', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await includeUnreviewed(user);
    expect(screen.getAllByTestId('review-mix').length).toBeGreaterThan(0);
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } }, preload: false });
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    const levels = Array.from(container.querySelectorAll('h1,h2,h3,h4')).map((h) => Number(h.tagName[1]));
    for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(1);
  });
});
