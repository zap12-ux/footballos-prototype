import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { TermsReview } from '../../components/playbook/TermsReview';
import type { Term } from '../../api/contracts';
import type { TermsApi } from '../../api/terms';

const t = (name: string): Term =>
  ({ id: `t-${name}`, teamId: 'x', versionId: 'v1', term: name, definition: 'd', sources: [], status: 'proposed', basis: 'text', note: '', decidedBy: null, decidedAt: null, version: 1, createdAt: '2026-10-10T12:30:00.000Z', updatedAt: '2026-10-10T12:30:00.000Z' }) as Term;

describe('flow: terms reload when extraction finishes', () => {
  it('re-reads only when the reload key changes', async () => {
    const list = vi.fn<TermsApi['list']>().mockResolvedValueOnce([]).mockResolvedValueOnce([t('Trips')]);
    const api = { list, decide: vi.fn(), edit: vi.fn() } as TermsApi;
    const props = { versionId: 'v1', versionLabel: 'v1', canDecide: true, documentTitles: new Map<string, string>(), api };
    const { rerender } = render(<TermsReview {...props} reloadKey="doc1:extracting:-" />);
    expect(await screen.findByText('No terms were found in this document.')).toBeInTheDocument();
    rerender(<TermsReview {...props} documentTitles={new Map()} reloadKey="doc1:extracting:-" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(list).toHaveBeenCalledTimes(1);
    rerender(<TermsReview {...props} reloadKey="doc1:ready:1" />);
    expect(await screen.findByText('Trips')).toBeInTheDocument();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });
});
