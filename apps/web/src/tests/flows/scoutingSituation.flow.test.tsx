import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '../shell/harness';

const OFFENSE = '/app/scouting?unit=offense&game=game-w10';

describe('scouting: down-and-distance filter (v2 C-03)', () => {
  it('offers the four situations, all downs pressed first', async () => {
    renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await screen.findAllByTestId('finding-count');
    const group = screen.getByRole('group', { name: 'Down and distance' });
    const buttons = within(group).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['All downs', '1st and 10', '2nd and long', '3rd and short']);
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the not-enough-plays state, names the filter in the sample line, and blocks snapshots', async () => {
    const user = userEvent.setup();
    renderApp(OFFENSE, { signedInAs: 'user-oc' });
    await screen.findAllByTestId('finding-count');
    await user.click(screen.getByRole('button', { name: '3rd and short' }));
    const empty = await screen.findByTestId('situation-empty');
    expect(empty.textContent).toMatch(/too few to report a tendency/);
    expect(empty.textContent).toMatch(/3rd and short means down 3, 3 or fewer yards to go/);
    expect(screen.getByTestId('report-meta').textContent).toContain('3rd and short');
    expect(screen.getByRole('button', { name: 'Save snapshot' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'All downs' }));
    await screen.findAllByTestId('finding-count');
    expect(screen.queryByTestId('situation-empty')).toBeNull();
  });
});
