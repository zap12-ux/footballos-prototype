import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { ScoutingFinding } from '../../api/contracts';
import { FindingCard } from '../../pages/ScoutingPage';

/** Backlog 17: evidence that cites a deleted film is plain text, never a link that lands on a dead page. */
const finding = {
  id: 'f1',
  kind: 'formation_frequency',
  reviewBasis: 'reviewed_only',
  statement: 'Even front.',
  numerator: 2,
  denominator: 2,
  percent: 100,
  sampleSize: 2,
  excludedReason: {},
  supportingEvidence: [
    { assetId: 'asset-gone', atSec: 42, note: null },
    { assetId: 'asset-live', atSec: 100, note: null },
  ],
  contraryEvidence: [{ assetId: 'asset-gone', atSec: 61, note: null }],
  gameIds: [],
  computedAt: '2026-10-24T09:00:00.000Z',
  computeVersion: 'v',
} as unknown as ScoutingFinding;

function renderCard(deleted?: Set<string>) {
  return render(
    <MemoryRouter>
      <FindingCard finding={finding} href={(p) => p} deletedAssetIds={deleted} />
    </MemoryRouter>,
  );
}

describe('deleted-film evidence references', () => {
  it('renders a known-deleted film as plain text with "(film deleted)" and no link; live evidence keeps its link', () => {
    renderCard(new Set(['asset-gone']));
    const gone = screen.getAllByTestId('deleted-evidence');
    expect(gone.map((n) => n.textContent)).toEqual(['0:42 (film deleted)', '1:01 (film deleted)']);
    gone.forEach((n) => expect(n.closest('a')).toBeNull());
    expect(screen.queryByRole('link', { name: '0:42' })).toBeNull();
    expect(screen.getByRole('link', { name: '1:40' })).toHaveAttribute('href', '/app/film/asset-live?t=100');
  });

  it('keeps every link when the asset status is not known', () => {
    renderCard(undefined);
    expect(screen.queryByTestId('deleted-evidence')).toBeNull();
    expect(screen.getByRole('link', { name: '0:42' })).toHaveAttribute('href', '/app/film/asset-gone?t=42');
  });
});
