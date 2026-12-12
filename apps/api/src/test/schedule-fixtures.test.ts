import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readScheduleFile, ScheduleFileError } from '../services/schedule-file.js';
import { previewSchedule } from '../services/schedule-import.js';
import { zonedToUtcIso } from '../services/time.js';

// Realistic schedule files (fixtures/schedules, fictional teams): an Excel export with a merged title row, a PDF of the
// same table, and an image-only "scan" of that PDF. See fixtures/schedules/build.mjs.

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../../fixtures/schedules');
const exp = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as {
  timezone: string; seasonStartsOn: string;
  rows: { week: number | null; kind: string; opponent: string | null; location: string | null; date: string; time: string | null }[];
};
const expected = exp.rows.map((r) => {
  const [y, m, d] = r.date.split('-').map(Number) as [number, number, number];
  const [h, min] = (r.time ?? '00:00').split(':').map(Number) as [number, number];
  return { week: r.week, kind: r.kind, opponentName: r.opponent, location: r.location, scheduledAt: zonedToUtcIso({ y, m, d }, { h, min }, exp.timezone) };
});
const load = (name: string) => readFileSync(join(dir, name));
const importFile = async (name: string) => {
  const { csv } = await readScheduleFile(load(name), name, { seasonStartsOn: exp.seasonStartsOn });
  const p = previewSchedule(csv, exp.timezone);
  return { csv, ...p, rows: p.rows.map(({ week, kind, opponentName, location, scheduledAt }) => ({ week, kind, opponentName, location, scheduledAt })) };
};

describe('schedule import on realistic files', () => {
  it('reads the season spreadsheet row for row', async () => {
    const r = await importFile('season-schedule.xlsx');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual(expected);
  });

  it('reads the text-layer PDF row for row', async () => {
    const r = await importFile('season-schedule.pdf');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual(expected);
  });

  it('fails honestly on the image-only scanned PDF', async () => {
    const err = await readScheduleFile(load('season-schedule-scan.pdf'), 'season-schedule-scan.pdf', { seasonStartsOn: exp.seasonStartsOn }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ScheduleFileError);
    expect((err as Error).message).toMatch(/no text layer/i);
    expect((err as Error).message).toMatch(/Excel or CSV/);
  });
});
