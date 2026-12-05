import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter } from 'react-router';
import type { Api } from '../../api/api';
import type { PlaybookDocument } from '../../api/contracts';
import { ApiProvider } from '../../api/hooks';
import { ApiError } from '../../api/api';
import { DocumentList } from '../../components/playbook/DocumentList';
import { DocumentUpload } from '../../components/playbook/DocumentUpload';
import { createDocumentUploadClient } from '../../playbook/documentUploadClient';
import { createFakeApi } from '../fakeApi';
import { existingDocument } from '../playbook/fakePlaybookServer';

function doc(extraction: NonNullable<PlaybookDocument['extraction']>): PlaybookDocument {
  return { ...existingDocument('doc-1', 'offense', 'Scanned install', 'asset-1', 'review'), extraction };
}

const base = { basis: 'model' as const, note: '4 concepts proposed.', conceptsProposed: 4, termsProposed: 0 };

function renderList(d: PlaybookDocument) {
  return render(
    <MemoryRouter>
      <DocumentList documents={[d]} jobs={[]} polling={false} jobsError={null} onReloadJobs={() => undefined} draftVersion={null} onShowVersion={() => undefined} />
    </MemoryRouter>,
  );
}

describe('extraction row wording', () => {
  it('shows the failure and not-attempted warnings and counts only unread pages', async () => {
    const { container } = renderList(
      doc({
        ...base,
        basis: 'none',
        conceptsProposed: 0,
        warnings: [
          'Page 2: the model could not read this page (its answer was cut off at the token limit), so nothing was proposed from it.',
          'The model returned reasoning text and no answer, so the model step was stopped. Use an instruct model (for example qwen3-vl:8b-instruct).',
          '2 pages were not attempted.',
        ],
        pagesWithoutText: 3,
      }),
    );
    expect(screen.getByText(/Page 2: the model could not read this page \(its answer was cut off/)).toBeTruthy();
    expect(screen.getByText(/stopped\. Use an instruct model/)).toBeTruthy();
    expect(screen.getByText('2 pages were not attempted.')).toBeTruthy();
    expect(screen.getByText(/3 pages had no readable text/)).toBeTruthy();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('a model-read scan carries no stale "no text layer" line and no unread-pages line', () => {
    renderList(doc({ ...base, warnings: [], pagesWithoutText: 0 }));
    expect(screen.queryByText(/no text layer/i)).toBeNull();
    expect(screen.queryByText(/had no readable text/i)).toBeNull();
  });
});

describe('duplicate upload', () => {
  it('says which document already holds the file and leaves the form ready', async () => {
    const existing = existingDocument('doc-9', 'offense', 'Base install', 'asset-dup', 'review');
    const shell = createFakeApi({ latencyMs: 0, signedInAs: 'hc' });
    const api = { ...shell, playbook: { ...shell.playbook, documents: async () => [existing] } } as unknown as Api;
    const client = createDocumentUploadClient(api, {
      hasher: async () => ({ skipped: false, sha256: 'a'.repeat(64) }),
      createDocument: async () => {
        throw new ApiError('conflict', 'This file was already uploaded to this team', 409, { existingAssetId: 'asset-dup' });
      },
    });
    const { container } = render(
      <ApiProvider api={api}>
        <DocumentUpload teamId="team" unit="offense" client={client} onFinished={() => undefined} onShowUnit={() => undefined} />
      </ApiProvider>,
    );
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText(/Playbook document/), new File(['%PDF-1.4 same'], 'same.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: 'Start upload' }));
    await waitFor(() => expect(screen.getByText('This exact file was already uploaded as Base install.')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Start upload' }).getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(/Looking for the existing copy/)).toBeNull();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
