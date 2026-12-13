import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ManualBaseline, baselineSummary, secondsPerPlay } from '../../film/ManualBaseline';

describe('manual tagging baseline', () => {
  beforeEach(() => localStorage.clear());

  it('computes seconds per play and refuses zero plays', () => {
    expect(secondsPerPlay({ seconds: 90, plays: 3 })).toBe(30);
    expect(secondsPerPlay({ seconds: 90, plays: 0 })).toBeNull();
    expect(baselineSummary([])).toMatch(/No manual-tagging runs/);
  });

  it('needs a whole number of plays, saves a run locally and keeps it across a remount', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ManualBaseline assetId="a1" />);
    await user.click(screen.getByRole('button', { name: /Start timer/ }));
    await user.click(screen.getByRole('button', { name: /Stop and save/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/whole number/);
    await user.type(screen.getByLabelText(/Plays tagged/), '4');
    await user.click(screen.getByRole('button', { name: /Stop and save/ }));
    expect(await screen.findByTestId('baseline-runs')).toHaveTextContent(/4 plays in/);
    unmount();
    render(<ManualBaseline assetId="a1" />);
    expect(screen.getByTestId('baseline-runs')).toHaveTextContent(/4 plays in/);
    render(<ManualBaseline assetId="other" />);
    expect(screen.getAllByTestId('baseline-runs')).toHaveLength(1);
  });
});
