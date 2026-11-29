import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider } from 'react-router';
import type { Api } from '../../api/api';
import { ApiProvider } from '../../api/hooks';
import { createTestRouter } from '../../app/router';
import { AuthProvider } from '../../auth/AuthContext';
import { draftStore } from '../../workspace/drafts';
import { workspaceStore } from '../../workspace/store';
import { createFakeApi } from '../fakeApi';
import { renderApp } from '../shell/harness';

describe('flow: sign-in edges', () => {
  it('an empty form is stopped in the browser with a plain message and no server call', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/sign-in');
    await screen.findByRole('heading', { level: 1, name: /^Sign in$/ });
    const calls: unknown[] = [];
    const original = api.auth.signIn;
    api.auth.signIn = async (input) => {
      calls.push(input);
      return original(input);
    };
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Enter your staff email and password/);
    expect(calls).toHaveLength(0);
  });

  it('an unknown email gets the same wording as a wrong password, so accounts are not revealed', async () => {
    const user = userEvent.setup();
    renderApp('/sign-in');
    await screen.findByRole('heading', { level: 1, name: /^Sign in$/ });
    await user.type(screen.getByLabelText(/^Email$/), 'nobody@winchester-hawks.demo');
    await user.type(screen.getByLabelText(/^Password$/), 'demo');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/That email and password do not match a staff account/);
  });

  it('an empty MFA code is refused with guidance, and the code step stays up', async () => {
    const user = userEvent.setup();
    renderApp('/sign-in');
    await screen.findByRole('heading', { level: 1, name: /^Sign in$/ });
    await user.type(screen.getByLabelText(/^Email$/), 'head.coach@winchester-hawks.demo');
    await user.type(screen.getByLabelText(/^Password$/), 'demo');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { level: 1, name: /Verification code/ });
    await user.click(screen.getByRole('button', { name: /^Verify$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Enter the six-digit code/);
    expect(screen.getByRole('heading', { level: 1, name: /Verification code/ })).toBeInTheDocument();
  });

  it('a signed-in coach who opens /sign-in is sent on to the requested page', async () => {
    const { router } = renderApp('/sign-in?next=%2Fapp%2Fstaff', { signedInAs: 'user-head' });
    expect(await screen.findByRole('heading', { level: 1, name: /^Staff$/ })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/app/staff'));
  });

  it('first run: a signed-in account that still has to enrol is held at /enroll-mfa from every workspace page', async () => {
    workspaceStore.reset();
    draftStore.reset();
    const shell = createFakeApi({ latencyMs: 0, signedInAs: 'user-head' });
    const api: Api = { ...shell, auth: { ...shell.auth, me: async () => { const me = await shell.auth.me(); return me ? { ...me, mfaEnrollmentRequired: true } : me; } } };
    const router = createTestRouter('/app/film');
    render(
      <ApiProvider api={api}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </ApiProvider>,
    );
    await waitFor(() => expect(router.state.location.pathname).toBe('/enroll-mfa'));
    expect(screen.queryByRole('heading', { level: 1, name: /Our Team Film/ })).not.toBeInTheDocument();
  });
});
