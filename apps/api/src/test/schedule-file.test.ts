import { crc32, deflateRawSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCHEDULE_FILE_MAX_BYTES } from '@footballos/contracts';
import { findTime, pdfLinesToRows, readScheduleFile } from '../services/schedule-file.js';
import { previewSchedule } from '../services/schedule-import.js';
import { call, makeTestApp, seedTeamWithStaff, type TestApp } from './helpers.js';

// Fake data only: invented team names, no real schools or people.

type Cell = { s: string } | { n: number; style?: number };
const serial = (y: number, m: number, d: number) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;

/** A minimal but real zip: stored local headers + deflated data + central directory. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const names = Object.keys(files);
  for (const name of names) {
    const nameBuf = Buffer.from(name);
    const data = Buffer.from(files[name]!, 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, comp);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(names.length, 8); end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function xlsx(rows: (Cell | null)[][]): Buffer {
  const strings: string[] = [];
  const idx = (s: string) => { let i = strings.indexOf(s); if (i < 0) { strings.push(s); i = strings.length - 1; } return i; };
  const col = (i: number) => String.fromCharCode(65 + i);
  const sheetRows = rows.map((r, ri) => {
    const cells = r.map((c, ci) => {
      if (!c) return '';
      const ref = `${col(ci)}${ri + 1}`;
      return 's' in c ? `<c r="${ref}" t="s"><v>${idx(c.s)}</v></c>` : `<c r="${ref}" s="${c.style ?? 0}"><v>${c.n}</v></c>`;
    }).join('');
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join('');
  return zip({
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets><sheet name="Schedule" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/styles.xml': '<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="h:mm\\ AM/PM"/><numFmt numFmtId="165" formatCode="m/d/yyyy\\ h:mm"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
    'xl/sharedStrings.xml': `<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
  });
}

const S = (s: string): Cell => ({ s });
const SCHEDULE_XLSX = xlsx([
  [S('Harvest (demo) 2026 Schedule')],
  [S('Week'), S('Date'), S('Opponent'), S('Location'), S('Time')],
  [{ n: 1 }, { n: serial(2026, 9, 4), style: 1 }, S('Riverbend Otters (demo)'), S('Home'), { n: 19 / 24, style: 2 }],
  [{ n: 2 }, S('Fri, Sep 11'), S('Cedar Hollow Lynx (demo)'), S('Away'), S('7:30 PM')],
  [{ n: 3 }, { n: serial(2026, 9, 18), style: 1 }, S('Bye')],
  [{ n: 4 }, { n: serial(2026, 9, 25) + 19.5 / 24, style: 3 }, S('Maple Ridge Hawks (demo)'), S('H'), null],
]);

describe('readScheduleFile: Excel', () => {
  it('reads dates, times, text dates and a date-time cell into the CSV the importer already validates', async () => {
    const r = await readScheduleFile(SCHEDULE_XLSX, 'schedule.xlsx', { seasonStartsOn: '2026-08-01' });
    expect(r.source).toBe('xlsx');
    expect(r.csv).toBe(
      'Week,Date,Opponent,Location,Time\n' +
      '1,2026-09-04,Riverbend Otters (demo),Home,19:00\n' +
      '2,2026-09-11,Cedar Hollow Lynx (demo),Away,7:30 PM\n' +
      '3,2026-09-18,Bye,,\n' +
      '4,2026-09-25,Maple Ridge Hawks (demo),H,19:30\n',
    );
    expect(r.warnings.join(' ')).toMatch(/year \(2026\) was assumed/);
    const p = previewSchedule(r.csv, 'America/New_York');
    expect(p.errors).toEqual([]);
    expect(p.rows.map((x) => [x.week, x.kind, x.opponentName, x.location])).toEqual([
      [1, 'regular', 'Riverbend Otters (demo)', 'home'],
      [2, 'regular', 'Cedar Hollow Lynx (demo)', 'away'],
      [3, 'bye', null, null],
      [4, 'regular', 'Maple Ridge Hawks (demo)', 'home'],
    ]);
  });

  it('says what is wrong instead of guessing', async () => {
    await expect(readScheduleFile(xlsx([[S('Notes')], [S('nothing useful here'), S('x')]]), 'a.xlsx', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/header row with an "Opponent" column/);
    await expect(readScheduleFile(Buffer.from('PK not really a zip file at all, just text'), 'a.xlsx', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/xlsx/i);
    await expect(readScheduleFile(Buffer.from('hello'), 'a.xlsx', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/not an Excel workbook/);
    await expect(readScheduleFile(Buffer.from('x'), 'a.xls', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/\.xls files are not supported/);
    await expect(readScheduleFile(Buffer.from('x'), 'a.docx', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/Unsupported file type/);
  });

  it('refuses a zip entry that inflates past the size limit', async () => {
    const bomb = zip({ 'xl/workbook.xml': 'x'.repeat(21 * 1024 * 1024) });
    await expect(readScheduleFile(bomb, 'bomb.xlsx', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/too large/);
  });
});

describe('pdfLinesToRows', () => {
  it('reads a date and an opponent from each line, with week, time and home/away when present', () => {
    const { rows, warnings } = pdfLinesToRows(
      [
        'Harvest (demo) Football 2026',
        'Week 1  Fri, Sep 4  vs Riverbend Otters (demo)  7:00 PM',
        'Sep 11 at Cedar Hollow Lynx (demo) 7:30 PM',
        '9/18 BYE',
        '10/2/2026 Maple Ridge Hawks (demo) (H) 7 pm',
        'Oct 9 @ Pine Valley Wolves (demo) 6:30 PM',
        'Oct 16 Hillcrest Rams (demo) – Home',
        'Oct 23',
        'Oct 30 Attleboro Bears (demo)',
        'Sep 11 at Cedar Hollow Lynx (demo) 7:30 PM',
      ],
      '2026-08-01',
    );
    expect(rows).toEqual([
      ['1', '2026-09-04', '19:00', 'Riverbend Otters (demo)', 'home', ''],
      ['', '2026-09-11', '19:30', 'Cedar Hollow Lynx (demo)', 'away', ''],
      ['', '2026-09-18', '', 'Bye', '', ''],
      ['', '2026-10-02', '19:00', 'Maple Ridge Hawks (demo)', 'home', ''],
      ['', '2026-10-09', '18:30', 'Pine Valley Wolves (demo)', 'away', ''],
      ['', '2026-10-16', '', 'Hillcrest Rams (demo)', 'home', ''],
      ['', '2026-10-30', '', 'Attleboro Bears (demo)', '', ''],
    ]);
    expect(warnings.join(' ')).toMatch(/1 line with a date but no opponent was skipped/);
    expect(warnings.join(' ')).toMatch(/year \(2026\) was assumed/);
  });

  it('puts January dates of a season that starts in the fall in the next year', () => {
    const { rows } = pdfLinesToRows(['Jan 9 Test Opponent (demo)'], '2026-09-01');
    expect(rows[0]![1]).toBe('2027-01-09');
  });
});

describe('readScheduleFile: PDF', () => {
  it('extracts text from a real PDF and returns best-effort rows with a warning to check them', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    ['Harvest (demo) 2026 Schedule', 'Sep 4 vs Riverbend Otters (demo) 7:00 PM', 'Sep 11 at Cedar Hollow Lynx (demo) 7:30 PM', 'Sep 18 Bye'].forEach((t, i) => {
      page.drawText(t, { x: 50, y: 740 - i * 24, size: 12, font });
    });
    const r = await readScheduleFile(Buffer.from(await doc.save()), 'schedule.pdf', { seasonStartsOn: '2026-08-01' });
    expect(r.source).toBe('pdf');
    expect(r.csv.split('\n')[0]).toBe('Week,Date,Time,Opponent,Location,Type');
    expect(r.csv).toContain('2026-09-04,19:00,Riverbend Otters (demo),home');
    expect(r.csv).toContain('2026-09-11,19:30,Cedar Hollow Lynx (demo),away');
    expect(r.csv).toContain('2026-09-18,,Bye');
    expect(r.warnings.join(' ')).toMatch(/best-effort/);
  }, 60_000);

  it('reports a PDF with no schedule lines', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText('Just a letter, no games listed here', { x: 50, y: 700, size: 12, font });
    await expect(readScheduleFile(Buffer.from(await doc.save()), 'letter.pdf', { seasonStartsOn: '2026-08-01' })).rejects.toThrow(/No schedule rows were found/);
  }, 60_000);
});

describe('POST /teams/:teamId/schedule-imports/file', () => {
  let t: TestApp;
  let f: Awaited<ReturnType<typeof seedTeamWithStaff>>;
  beforeAll(async () => {
    t = makeTestApp();
    f = await seedTeamWithStaff(t, 'SchedFile (demo)');
  });
  afterAll(() => t.close());

  const url = (name: string, seasonId = f.season.id) => `/api/v1/teams/${f.team.id}/schedule-imports/file?seasonId=${seasonId}&filename=${encodeURIComponent(name)}`;
  const upload = async (name: string, body: Buffer | string, cookie: string | null = f.hc.cookie, seasonId?: string) => {
    const res = await t.app.request(url(name, seasonId), { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(cookie ? { cookie } : {}) }, body: typeof body === 'string' ? body : new Uint8Array(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  it('previews an Excel schedule, then applying it creates the games', async () => {
    const res = await upload('schedule.xlsx', SCHEDULE_XLSX);
    expect(res.status).toBe(201);
    expect(res.body.source).toBe('xlsx');
    expect(res.body.import).toMatchObject({ status: 'previewed', filename: 'schedule.xlsx', rowCount: 4, errors: [] });
    expect(res.body.import.rows.map((r: any) => r.opponentName)).toEqual(['Riverbend Otters (demo)', 'Cedar Hollow Lynx (demo)', null, 'Maple Ridge Hawks (demo)']);
    expect(res.body.warnings.length).toBeGreaterThan(0);
    const applied = await call(t, 'POST', `/api/v1/schedule-imports/${res.body.import.id}/apply`, {}, f.hc.cookie);
    expect(applied.status).toBe(200);
    const games = await call(t, 'GET', `/api/v1/teams/${f.team.id}/seasons/${f.season.id}/games`, undefined, f.hc.cookie);
    expect(games.body.items.map((g: any) => g.week)).toEqual([1, 2, 3, 4]);
  });

  it('accepts a .csv file through the same route', async () => {
    const res = await upload('schedule.csv', 'week,opponent,location,date\n9,Test Opponent (demo),home,2026-11-06\n');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ source: 'csv', import: { rowCount: 1, errors: [] } });
  });

  it('rejects what it cannot read with a plain message and a 400', async () => {
    const xls = await upload('old.xls', 'x');
    expect(xls.status).toBe(400);
    expect(xls.body.error.message).toMatch(/\.xls/);
    expect((await upload('fake.xlsx', 'hello')).status).toBe(400);
    expect((await upload('fake.pdf', 'hello')).status).toBe(400);
    expect((await upload('empty.xlsx', '')).status).toBe(400);
    const big = await upload('big.csv', Buffer.alloc(SCHEDULE_FILE_MAX_BYTES + 1, 0x61));
    expect(big.status).toBe(400);
    expect(big.body.error.message).toMatch(/larger than 5 MB/);
  });

  it('is limited to head coaches and coordinators, signed in, on a season of the team', async () => {
    expect((await upload('schedule.xlsx', SCHEDULE_XLSX, f.vw.cookie)).status).toBe(403);
    expect((await upload('schedule.xlsx', SCHEDULE_XLSX, f.pc.cookie)).status).toBe(403);
    expect((await upload('schedule.xlsx', SCHEDULE_XLSX, null)).status).toBe(401);
    expect((await upload('schedule.xlsx', SCHEDULE_XLSX, f.hc.cookie, crypto.randomUUID())).status).toBe(404);
    expect((await upload('schedule.xlsx', SCHEDULE_XLSX, f.oc.cookie)).status).toBe(201);
  });
});

describe('realistic schedule lines (backlog 24)', () => {
  it('reads am/pm times, including noon and midnight', () => {
    expect(findTime('7:00 PM')?.hhmm).toBe('19:00');
    expect(findTime('10:30 AM')?.hhmm).toBe('10:30');
    expect(findTime('12:00 PM')?.hhmm).toBe('12:00');
    expect(findTime('12:15 AM')?.hhmm).toBe('00:15');
    expect(findTime('1 p.m.')?.hhmm).toBe('13:00');
  });

  it('takes a bare leading number as the week and keeps it out of the opponent', () => {
    const { rows } = pdfLinesToRows(['1 Fri, Sep 4 7:00 PM Cedar Falls Lions Home', '10 Fri, Nov 6 10:30 AM Summit Ridge Eagles Away'], '2026-08-01');
    expect(rows).toEqual([
      ['1', '2026-09-04', '19:00', 'Cedar Falls Lions', 'home', ''],
      ['10', '2026-11-06', '10:30', 'Summit Ridge Eagles', 'away', ''],
    ]);
  });

  it('flags scrimmage lines and keeps the team name clean', () => {
    const { rows } = pdfLinesToRows(['Fri, Aug 21 7:00 PM Pine Ridge Wolves Away Scrimmage', 'Aug 28 Jamboree at Lakeview Falcons'], '2026-08-01');
    expect(rows[0]).toEqual(['', '2026-08-21', '19:00', 'Pine Ridge Wolves', 'away', 'scrimmage']);
    expect(rows[1]![3]).toBe('Lakeview Falcons');
    expect(rows[1]![5]).toBe('jamboree');
  });

  it('turns a BYE line into a bye row with no location', () => {
    const { rows } = pdfLinesToRows(['4 Fri, Sep 25 BYE'], '2026-08-01');
    expect(rows).toEqual([['4', '2026-09-25', '', 'Bye', '', '']]);
  });
});
