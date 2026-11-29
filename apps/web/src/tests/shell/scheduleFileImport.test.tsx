import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import { ApiProvider } from '../../api/hooks';
import { createTestRouter } from '../../app/router';
import { AuthProvider } from '../../auth/AuthContext';
import { draftStore } from '../../workspace/drafts';
import { setupSession } from '../../workspace/setupSession';
import { workspaceStore } from '../../workspace/store';
import { createFakeApi } from '../fakeApi';

const HEAD = 'user-head';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  workspaceStore.reset();
  draftStore.reset();
  setupSession.reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Fake data only: invented team names.
const PREVIEW = {
  import: {
    id: 'imp-1', teamId: 't', seasonId: 's', filename: 'schedule.xlsx', status: 'previewed', mapping: {}, rowCount: 2, errors: [], createdBy: 'u', createdAt: '2026-11-29T12:00:00.000Z',
    rows: [
      { row: 2, week: 1, kind: 'regular', opponentName: 'Riverbend Otters (demo)', location: 'home', scheduledAt: '2026-09-04T23:00:00.000Z', notes: '' },
      { row: 3, week: 2, kind: 'bye', opponentName: null, location: null, scheduledAt: '2026-09-11T16:00:00.000Z', notes: '' },
    ],
  },
  source: 'xlsx',
  warnings: ["Some dates had no year; the season's year (2026) was assumed. Check them in the preview."],
};

function renderSchedule(fetchImpl: typeof fetch) {
  vi.stubGlobal('fetch', fetchImpl);
  const api = createFakeApi({ latencyMs: 0, signedInAs: HEAD });
  render(
    <ApiProvider api={api}>
      <AuthProvider>
        <RouterProvider router={createTestRouter('/app/schedule')} />
      </AuthProvider>
    </ApiProvider>,
  );
}

async function openImport(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('heading', { level: 2, name: /Import a schedule from Excel, PDF or CSV/ }));
  return screen.getByLabelText(/^Schedule file \(\.xlsx, \.pdf or \.csv, up to 5 MB\)/) as HTMLInputElement;
}

describe('schedule file import (Excel, PDF or CSV)', () => {
  it('sends the raw file to the file route, then shows the preview with how the file was read', async () => {
    const user = userEvent.setup();
    const calls: { url: string; init?: RequestInit }[] = [];
    renderSchedule((async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return String(url).includes('/schedule-imports/file') ? json(201, PREVIEW) : json(404, { error: { message: 'No route' } });
    }) as unknown as typeof fetch);
    const input = await openImport(user);
    const file = new File([new Uint8Array([80, 75, 3, 4])], 'schedule.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await user.upload(input, file);

    expect(await screen.findByText('Riverbend Otters (demo)')).toBeInTheDocument();
    const call = calls.find((c) => c.url.includes('/schedule-imports/file'))!;
    expect(call.url).toMatch(/\/teams\/[^/]+\/schedule-imports\/file\?seasonId=[^&]+&filename=schedule\.xlsx$/);
    expect(call.init?.method).toBe('POST');
    expect(call.init?.body).toBe(file);
    expect((call.init?.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream');

    const notice = screen.getByText('How the file was read').closest('div')!;
    expect(within(notice).getByText(/season's year \(2026\) was assumed/)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Schedule import preview')).getByText('Bye')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Apply 2 games$/ })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /^Discard preview$/ }));
    expect(screen.queryByText('How the file was read')).not.toBeInTheDocument();
  });

  it("shows the server's plain-language reason when the file cannot be read", async () => {
    const user = userEvent.setup();
    renderSchedule((async () => json(400, { error: { code: 'validation_error', message: 'Old .xls files are not supported. Open the file in Excel, choose Save As, and pick .xlsx or CSV.' } })) as unknown as typeof fetch);
    const input = await openImport(user);
    await user.upload(input, new File(['x'], 'schedule.xlsx'));
    expect(await screen.findByText(/Old \.xls files are not supported/)).toBeInTheDocument();
    expect(screen.queryByText('How the file was read')).not.toBeInTheDocument();
  });

  it('refuses a file over 5 MB before sending it', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.fn(async (_url: string) => json(201, PREVIEW));
    renderSchedule(fetchSpy as unknown as typeof fetch);
    const input = await openImport(user);
    await user.upload(input, new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.pdf'));
    expect(await screen.findByText(/larger than 5 MB/)).toBeInTheDocument();
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/schedule-imports/file'))).toBe(false);
  });
});
