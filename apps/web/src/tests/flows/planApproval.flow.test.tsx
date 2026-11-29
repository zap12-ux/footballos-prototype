import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../shell/harness';

const PLANS = '/app/plans?unit=offense&game=game-w10';

describe('flow: game plan submit and approve', () => {
  it('a coordinator submits a draft for review, and the draft is no longer submittable', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PLANS, { signedInAs: 'user-oc' });
    await user.click(await screen.findByRole('button', { name: /Submit for review/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Submit for review/ })).not.toBeInTheDocument());
    const v2 = (await api.plans.get('game-w10', 'offense')).versions.find((v) => v.id === 'pv-off-2')!;
    expect(v2.status).toBe('in_review');
  });

  it('a unit coordinator approves in one click, with no override form, and the earlier version is marked superseded', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PLANS, { signedInAs: 'user-oc' });
    expect(screen.queryByRole('button', { name: /override/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Approve v2$/ }));
    expect(screen.queryByTestId('override-form')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('approval-history')).toHaveTextContent(/Approved .* by Marcus Ellery/));
    expect(screen.getByTestId('approval-history')).not.toHaveTextContent(/override/);
    const versions = (await api.plans.get('game-w10', 'offense')).versions;
    expect(versions.find((v) => v.id === 'pv-off-2')).toMatchObject({ status: 'approved', override: false, overrideReason: null, approvedBy: 'user-oc' });
    expect(versions.find((v) => v.id === 'pv-off-1')).toMatchObject({ status: 'superseded', supersededByVersionId: 'pv-off-2' });
  });

  it('only a coordinator of the unit or the head coach sees Approve; position coaches and the other unit’s coordinator do not', async () => {
    const offenseLine = renderApp(PLANS, { signedInAs: 'user-ol' });
    await screen.findByRole('combobox', { name: /Version/ });
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    offenseLine.unmount();

    renderApp(PLANS, { signedInAs: 'user-dc' });
    await screen.findByRole('combobox', { name: /Version/ });
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
  });

  it('the override form can be left without approving, and the version stays a draft', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PLANS, { signedInAs: 'user-head' });
    await user.click(await screen.findByRole('button', { name: /^Approve v2 \(override\)$/ }));
    expect(await screen.findByTestId('override-form')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Cancel/ }));
    expect(screen.queryByTestId('override-form')).not.toBeInTheDocument();
    expect((await api.plans.get('game-w10', 'offense')).versions.find((v) => v.id === 'pv-off-2')!.status).toBe('draft');
  });
});
