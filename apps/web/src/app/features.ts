/**
 * Capability registry for the v2 design. A capability that is not built yet renders the
 * UnderConstruction page in its place (in every environment, including production) instead of
 * a half-working screen. To ship a capability: build the page, then set `status: 'available'`
 * and point `element` at it in router.tsx.
 */
export type FeatureId = 'collaboration' | 'notifications' | 'annotation' | 'film-room' | 'setup';

export interface Feature {
  id: FeatureId;
  path: string;
  title: string;
  summary: string;
  planned: string[];
  status: 'available' | 'planned';
}

export const FEATURES: Feature[] = [
  {
    id: 'collaboration',
    path: 'collaboration',
    title: 'Staff collaboration',
    summary: 'Comments on a play, playlists of clips, and a shared folder for the staff.',
    planned: ['Comments on a play, with mentions and resolve/reopen', 'Playlists of clips for a unit meeting', 'A shared folder with sync status: synced, syncing, conflict', 'Share package: one file a coach can open without the app'],
    status: 'planned',
  },
  {
    id: 'notifications',
    path: 'notifications',
    title: 'Notifications',
    summary: 'An in-app inbox for tags to review, comments and playlist changes.',
    planned: ['Inbox grouped as New and Earlier, with filters', 'Alerts for finished imports, new comments and plan changes', 'No email or phone push'],
    status: 'planned',
  },
  {
    id: 'annotation',
    path: 'annotation',
    title: 'Drawing and annotation',
    summary: 'Draw routes, circles and labels on a play frame; drawings stay with the play.',
    planned: ['Route, arrow, circle, label and eraser tools', 'Four colours; drawings snap to the play frame', 'An "on this play" list showing who drew what'],
    status: 'planned',
  },
  {
    id: 'film-room',
    path: 'film-room',
    title: 'Film-room mode',
    summary: 'A large-type, one-play-at-a-time view for a projector or TV.',
    planned: ['22 to 30 pt type and high contrast for a bright room', 'Keyboard control: Space to pause, J back 5 s, L next play', 'Tablet and phone layouts for sideline review'],
    status: 'planned',
  },
  {
    id: 'setup',
    path: 'setup',
    title: 'First-run setup',
    summary: 'A guided checklist: connect the AI model, choose the film folder, add staff.',
    planned: ['Detect whether Ollama is running and the model is installed', 'Choose a film folder and check files are available offline', 'Add staff, with a reminder to check school or district rules on sharing film'],
    status: 'planned',
  },
];

export function featureById(id: FeatureId): Feature {
  const f = FEATURES.find((x) => x.id === id);
  if (!f) throw new Error(`Unknown feature: ${id}`);
  return f;
}
