import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import type { Api } from '../../api/api';
import type { Opponent, Season } from '../../api/contracts';
import { ApiProvider } from '../../api/hooks';
import { createTestRouter } from '../../app/router';
import { AuthProvider } from '../../auth/AuthContext';
import { draftStore } from '../../workspace/drafts';
import { setupSession } from '../../workspace/setupSession';
import { workspaceStore } from '../../workspace/store';
import { createFakeApi } from '../fakeApi';

const HEAD = 'user-head';
const SECRET = 'JBSWY3DPEHPK3PXP';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const failure = (status: number, message: string) => json(status, { error: { code: 'internal_error', message, details: {}, requestId: 'req-1' } });

beforeEach(() => {
  workspaceStore.reset();
  draftStore.reset();
  setupSession.reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('authenticator enrolment (first sign-in for a head coach or coordinator)', () => {
  /** A signed-in head coach whose account still has to enrol, on the shared in-memory shell API. */
  function renderEnrol(fetchImpl: typeof fetch, { strict = false } = {}) {
    vi.stubGlobal('fetch', fetchImpl);
    const shell = createFakeApi({ latencyMs: 0, signedInAs: HEAD });
    const api: Api = { ...shell, auth: { ...shell.auth, me: async () => { const me = await shell.auth.me(); return me ? { ...me, mfaEnrollmentRequired: true } : me; } } };
    const tree = (
      <ApiProvider api={api}>
        <AuthProvider>
          <RouterProvider router={createTestRouter('/enroll-mfa')} />
        </AuthProvider>
      </ApiProvider>
    );
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  }

  it('asks the server for one key, even where StrictMode runs the effect twice', async () => {
    let setups = 0;
    renderEnrol(
      (async (url: string) => {
        if (String(url).endsWith('/auth/mfa/setup')) {
          setups += 1;
          return json(200, { secret: `${SECRET}${setups}`, otpauthUrl: `otpauth://totp/Example?secret=${SECRET}${setups}` });
        }
        return failure(404, 'No route');
      }) as unknown as typeof fetch,
      { strict: true },
    );
    expect(await screen.findByText(`${SECRET}1`)).toBeInTheDocument();
    expect(setups).toBe(1);
    expect(screen.getByRole('group', { name: /^Setup key/ })).toHaveTextContent(`${SECRET}1`);
    expect(screen.getByLabelText(/Six-digit code/)).toHaveAttribute('type', 'text');
    expect(screen.getByText(/for example Google Authenticator/)).toBeInTheDocument();
  });

  it('offers Try again when the key cannot be fetched, and shows the key once it can', async () => {
    const user = userEvent.setup();
    let setups = 0;
    renderEnrol(
      (async (url: string) => {
        if (!String(url).endsWith('/auth/mfa/setup')) return failure(404, 'No route');
        setups += 1;
        return setups === 1 ? failure(503, 'The server is busy. Try again in a moment.') : json(200, { secret: SECRET, otpauthUrl: `otpauth://totp/Example?secret=${SECRET}` });
      }) as unknown as typeof fetch,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is busy.');
    expect(screen.getByRole('button', { name: /^Confirm$/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /^Try again$/ }));
    expect(await screen.findByText(SECRET)).toBeInTheDocument();
    expect(setups).toBe(2);
    expect(screen.queryByRole('button', { name: /^Try again$/ })).not.toBeInTheDocument();
  });

  it('moves focus to the recovery-codes heading, warns about refreshing, and lets the coach print them', async () => {
    const user = userEvent.setup();
    renderEnrol(
      (async (url: string) => {
        if (String(url).endsWith('/auth/mfa/setup')) return json(200, { secret: SECRET, otpauthUrl: `otpauth://totp/Example?secret=${SECRET}` });
        if (String(url).endsWith('/auth/mfa/verify')) return json(200, { mfaVerified: true, recoveryCodes: ['aaaa-1111', 'bbbb-2222'] });
        return failure(404, 'No route');
      }) as unknown as typeof fetch,
    );
    await screen.findByText(SECRET);
    await user.type(screen.getByLabelText(/Six-digit code/), '123456');
    await user.click(screen.getByRole('button', { name: /^Confirm$/ }));
    const heading = await screen.findByRole('heading', { level: 1, name: /^Save your recovery codes$/ });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText(/do not refresh or close this page/)).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Recovery codes' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: /^Print$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Continue to the workspace$/ })).toBeDisabled();
  });
});

describe('schedule setup panel (a team with no season and no opponents)', () => {
  async function renderBlankTeam() {
    vi.useRealTimers();
    const shell = createFakeApi({ latencyMs: 0, signedInAs: HEAD });
    const teamId = (await shell.teams.list())[0]!.id;
    const seasonTemplate = (await shell.seasons.list(teamId))[0]!;
    const opponentTemplate = (await shell.seasons.opponents(teamId))[0]!;
    let seasons: Season[] = [];
    let opponents: Opponent[] = [];
    const posts: string[] = [];
    let gate: Promise<void> | null = null;
    const api: Api = {
      ...shell,
      seasons: { ...shell.seasons, list: async () => [...seasons], opponents: async () => [...opponents], games: async () => [] },
    };
    vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (String(url).endsWith(`/teams/${teamId}/seasons`)) {
        posts.push('season');
        seasons = [{ ...seasonTemplate, id: 'season-new', label: body.label, isCurrent: true }];
        return json(201, seasons[0]);
      }
      if (String(url).endsWith(`/teams/${teamId}/opponents`)) {
        posts.push(`opponent:${body.name}`);
        if (gate) await gate;
        const created = { ...opponentTemplate, id: `opp-${opponents.length + 1}`, name: body.name, shortName: body.shortName ?? body.name };
        opponents = [...opponents, created];
        return json(201, created);
      }
      return failure(404, 'No route');
    }) as unknown as typeof fetch);
    render(
      <ApiProvider api={api}>
        <AuthProvider>
          <RouterProvider router={createTestRouter('/app/schedule')} />
        </AuthProvider>
      </ApiProvider>,
    );
    return { posts, hold: (g: Promise<void>) => { gate = g; } };
  }

  it('keeps the panel open for every opponent, confirms each add, and closes on Done', async () => {
    const user = userEvent.setup();
    const { posts } = await renderBlankTeam();
    await screen.findByRole('heading', { level: 2, name: /^Set up your season$/ });

    // Season first (the order the form encourages): the panel must survive the opponent that completes the set.
    await user.click(screen.getByRole('button', { name: /^Add season$/ }));
    // The workspace reloads and the page remounts, so look the confirmation up again rather than hold the old node.
    await waitFor(() => expect(screen.getByText('Season added.')).toHaveFocus());

    await user.type(screen.getByLabelText('Opponent name'), 'Eastside High');
    await user.click(screen.getByRole('button', { name: /^Add opponent$/ }));
    await waitFor(() => expect(screen.getByText('Added Eastside High.')).toHaveFocus());
    // Season and an opponent now exist, yet the panel is still there with its confirmation and the opponent form.
    expect(screen.getByRole('heading', { level: 2, name: /^Set up your season$/ })).toBeInTheDocument();
    expect(screen.getByText(/Opponents so far: Eastside High\./)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Add a season' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Opponent name'), 'Westside Prep');
    await user.click(screen.getByRole('button', { name: /^Add opponent$/ }));
    expect(await screen.findByText('Added Westside Prep.')).toBeInTheDocument();
    expect(screen.getByText(/Opponents so far: Eastside High, Westside Prep\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Done$/ }));
    expect(screen.queryByRole('heading', { level: 2, name: /^Set up your season$/ })).not.toBeInTheDocument();
    expect(posts).toEqual(['season', 'opponent:Eastside High', 'opponent:Westside Prep']);

    // Later, an opponent that is not on the list can still be added from the Add a game card.
    await user.click(await screen.findByRole('button', { name: /^Add an opponent$/ }));
    const field = await screen.findByLabelText('Opponent name');
    await waitFor(() => expect(field).toHaveFocus());
  });

  it('a second tap while an add is in flight creates nothing extra and the button says it is working', async () => {
    const user = userEvent.setup();
    const { posts, hold } = await renderBlankTeam();
    await screen.findByRole('heading', { level: 2, name: /^Set up your season$/ });
    let release!: () => void;
    hold(new Promise<void>((resolve) => { release = resolve; }));
    await user.type(screen.getByLabelText('Opponent name'), 'Eastside High');
    const add = screen.getByRole('button', { name: /^Add opponent$/ });
    await user.click(add);
    // Both forms share the one in-flight add, so both buttons say so and neither can start a second one.
    const working = await screen.findAllByRole('button', { name: /^Adding…$/ });
    working.forEach((button) => expect(button).toBeDisabled());
    await user.click(working[0]!);
    release();
    await screen.findByText('Added Eastside High.');
    expect(posts.filter((p) => p.startsWith('opponent:'))).toEqual(['opponent:Eastside High']);
  });

  it('the first-run inputs are styled text and date fields, not browser-default controls', async () => {
    await renderBlankTeam();
    await screen.findByRole('heading', { level: 2, name: /^Set up your season$/ });
    for (const name of ['Season name', 'Opponent name', 'Short name (optional)']) expect(screen.getByLabelText(name)).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Starts')).toHaveAttribute('type', 'date');
    expect(screen.getByLabelText('Ends')).toHaveAttribute('type', 'date');
  });
});
