import { useSyncExternalStore } from 'react';

/**
 * State of the schedule page's first-run setup panel that has to outlive a workspace reload.
 * Adding a season or an opponent reloads the workspace, and the shell swaps its pages for a
 * "loading" notice while that runs, so the panel remounts and its own state is gone. This
 * small store keeps the panel open, the confirmation, and where focus should land.
 */
export interface SetupSession {
  teamId: string | null;
  open: boolean;
  notice: string | null;
  /** Where the remounted panel puts focus once: the confirmation, or the opponent field. */
  focus: 'notice' | 'opponent' | null;
  /** The workspace lists as they were when the add was made: focus waits until the reloaded lists replace them. */
  stale: { seasons: unknown; opponents: unknown } | null;
}

const EMPTY: SetupSession = { teamId: null, open: false, notice: null, focus: null, stale: null };
let current: SetupSession = EMPTY;
const listeners = new Set<() => void>();

const set = (next: SetupSession) => {
  current = next;
  listeners.forEach((l) => l());
};

export const setupSession = {
  get: () => current,
  /** A season or opponent was just added: keep the panel open and say so. */
  added(teamId: string, notice: string, stale: { seasons: unknown; opponents: unknown }) {
    set({ teamId, open: true, notice, focus: 'notice', stale });
  },
  /** The coach asked to add another opponent from outside the panel. */
  openForOpponent(teamId: string) {
    set({ teamId, open: true, notice: null, focus: 'opponent', stale: null });
  },
  /** The remounted panel took its focus. */
  focused() {
    if (current.focus) set({ ...current, focus: null });
  },
  close() {
    set(EMPTY);
  },
  reset() {
    current = EMPTY;
  },
};

export function useSetupSession(): SetupSession {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current,
  );
}
