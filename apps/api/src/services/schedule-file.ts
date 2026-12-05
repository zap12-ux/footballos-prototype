import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentError, extractDocument } from '@footballos/media';
import { detectMapping } from './schedule-import.js';
import { parseDateCell, parseTimeCell } from './time.js';
import { XlsxError, readXlsx } from './xlsx.js';

/**
 * Turns an uploaded schedule file (.xlsx, .pdf or .csv) into the CSV text that `previewSchedule` already validates,
 * so the preview, per-row errors and apply step are the same for every format. Excel is read cell by cell. PDF is
 * best-effort: text lines that hold a date and an opponent become rows, and the coach checks every row in the
 * preview before anything is saved.
 */

export class ScheduleFileError extends Error {}

export type ScheduleFileResult = { csv: string; source: 'xlsx' | 'pdf' | 'csv'; warnings: string[] };

const MAX_CSV_CHARS = 2_000_000;
const MAX_PDF_PAGES = 12;
const HEADER_SCAN_ROWS = 40;

const pad = (n: number): string => String(n).padStart(2, '0');

// --- loose dates and times ---------------------------------------------------------------------------

const MONTH_NUMBER: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_WORD = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

type FoundDate = { iso: string; yearAssumed: boolean; start: number; end: number };

function isoOf(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/** A date with no year belongs to the season's calendar year, or the next one when it falls well before the season starts. */
function inferYear(m: number, d: number, seasonStartsOn: string): number {
  const sy = Number(seasonStartsOn.slice(0, 4));
  const start = Date.UTC(sy, Number(seasonStartsOn.slice(5, 7)) - 1, Number(seasonStartsOn.slice(8, 10)));
  return Date.UTC(sy, m - 1, d) < start - 60 * 86_400_000 ? sy + 1 : sy;
}

export function findDate(text: string, seasonStartsOn: string): FoundDate | null {
  const at = (m: RegExpExecArray, iso: string | null, yearAssumed: boolean): FoundDate | null => (iso ? { iso, yearAssumed, start: m.index, end: m.index + m[0].length } : null);
  let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(text);
  if (m) return at(m, isoOf(Number(m[1]), Number(m[2]), Number(m[3])), false);
  m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(text);
  if (m) {
    const y = Number(m[3]);
    return at(m, isoOf(y < 100 ? 2000 + y : y, Number(m[1]), Number(m[2])), false);
  }
  m = new RegExp(`\\b${MONTH_WORD}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i').exec(text);
  if (m) {
    const month = MONTH_NUMBER[m[1]!.slice(0, 3).toLowerCase()]!;
    const day = Number(m[2]);
    const y = m[3] ? Number(m[3]) : inferYear(month, day, seasonStartsOn);
    return at(m, isoOf(y, month, day), !m[3]);
  }
  m = /\b(\d{1,2})\/(\d{1,2})\b(?!\/)/.exec(text);
  if (m) return at(m, isoOf(inferYear(Number(m[1]), Number(m[2]), seasonStartsOn), Number(m[1]), Number(m[2])), true);
  return null;
}

type FoundTime = { hhmm: string; start: number; end: number };

export function findTime(text: string): FoundTime | null {
  let m = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s?m\b\.?/i.exec(text);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] ?? 0);
    if (h >= 1 && h <= 12 && min <= 59) {
      if (m[3]!.toLowerCase() === 'p' && h !== 12) h += 12;
      if (m[3]!.toLowerCase() === 'a' && h === 12) h = 0;
      return { hhmm: `${pad(h)}:${pad(min)}`, start: m.index, end: m.index + m[0].length };
    }
  }
  m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (m) return { hhmm: `${pad(Number(m[1]))}:${m[2]}`, start: m.index, end: m.index + m[0].length };
  return null;
}

// --- csv out -----------------------------------------------------------------------------------------

const csvCell = (s: string): string => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const toCsv = (rows: string[][]): string => `${rows.map((r) => r.map(csvCell).join(',')).join('\n')}\n`;

function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>();
  return raw.map((h, i) => {
    const base = h.trim() || `Column ${i + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

// --- excel -------------------------------------------------------------------------------------------

function xlsxToCsv(bytes: Buffer, seasonStartsOn: string, warnings: string[]): string {
  let sheet;
  let sheetNames: string[];
  try {
    ({ sheet, sheetNames } = readXlsx(bytes));
  } catch (e) {
    if (e instanceof XlsxError) throw new ScheduleFileError(e.message);
    throw e;
  }
  if (sheetNames.length > 1) warnings.push(`The workbook has ${sheetNames.length} sheets; the first one with data, "${sheet.name}", was read.`);
  const rows = sheet.rows;
  let headerRow = -1;
  for (let i = 0; i < Math.min(rows.length, HEADER_SCAN_ROWS); i++) {
    const texts = rows[i]!.map((c) => c.text.trim());
    if (texts.filter(Boolean).length < 2) continue;
    if (Object.values(detectMapping(uniqueHeaders(texts))).includes('opponent')) { headerRow = i; break; }
  }
  if (headerRow < 0) {
    throw new ScheduleFileError('Could not find a header row with an "Opponent" column in the first 40 rows. Add a header row such as Week, Date, Time, Opponent, Location.');
  }
  const data = rows.slice(headerRow + 1).filter((r) => r.some((c) => c.text.trim() !== '' || c.time));
  const headers = uniqueHeaders(rows[headerRow]!.map((c) => c.text));
  const width = Math.max(headers.length, ...data.map((r) => r.length));
  while (headers.length < width) headers.push(`Column ${headers.length + 1}`);
  const mapping = detectMapping(headers);
  const dateCol = headers.findIndex((h) => mapping[h] === 'date');
  let timeCol = headers.findIndex((h) => mapping[h] === 'time');
  if (timeCol < 0 && data.some((r) => r.some((c) => c.time))) {
    headers.push('Time');
    timeCol = headers.length - 1;
  }
  let yearAssumed = false;
  // Footnotes and other free text under the table ("Schedule subject to change") have no opponent and no date.
  const oppCol = headers.findIndex((h) => mapping[h] === 'opponent');
  const isGameRow = (r: (typeof data)[number]): boolean => !!r[oppCol]?.text.trim() || (dateCol >= 0 && (!!r[dateCol]?.text.trim() || !!r[dateCol]?.time));
  const noteRows = data.filter((r) => !isGameRow(r)).length;
  if (noteRows > 0) warnings.push(`${noteRows} row${noteRows === 1 ? '' : 's'} with no opponent and no date (notes or footers) ${noteRows === 1 ? 'was' : 'were'} skipped.`);
  const out = data.filter(isGameRow).map((r) => {
    const cells = headers.map((_h, c) => (r[c]?.text ?? '').trim());
    if (dateCol >= 0 && cells[dateCol] && !parseDateCell(cells[dateCol]!)) {
      const d = findDate(cells[dateCol]!, seasonStartsOn);
      if (d) {
        cells[dateCol] = d.iso;
        yearAssumed ||= d.yearAssumed;
      }
    }
    if (timeCol >= 0) {
      if (!cells[timeCol] && dateCol >= 0 && r[dateCol]?.time) cells[timeCol] = r[dateCol]!.time!;
      else if (cells[timeCol] && !parseTimeCell(cells[timeCol]!)) {
        const t = findTime(cells[timeCol]!);
        if (t) cells[timeCol] = t.hhmm;
      }
    }
    return cells;
  });
  if (yearAssumed) warnings.push(`Some dates had no year; the season's year (${seasonStartsOn.slice(0, 4)}) was assumed. Check them in the preview.`);
  return toCsv([headers, ...out]);
}

// --- pdf ---------------------------------------------------------------------------------------------

const WEEKDAY_TAIL = /\b(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?\s*$/i;

/** Reads schedule rows out of text lines: a line needs a date and an opponent. Exported for tests. */
export function pdfLinesToRows(lines: string[], seasonStartsOn: string): { rows: string[][]; warnings: string[] } {
  const warnings: string[] = [];
  const rows: string[][] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let yearAssumed = false;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    const d = findDate(line, seasonStartsOn);
    if (!d) continue;
    const before = line.slice(0, d.start).replace(WEEKDAY_TAIL, '');
    let rest = `${before} ${line.slice(d.end)}`;
    const t = findTime(rest);
    if (t) rest = `${rest.slice(0, t.start)} ${rest.slice(t.end)}`;
    let kind = '';
    rest = rest.replace(/\b(scrimmage|jamboree|preseason)\b/i, (_m, w: string) => { kind = w.toLowerCase(); return ' '; });
    let week = '';
    // A bare number ahead of the date is the week column ("1  Fri, Sep 4 ...").
    const lead = /^\s*(\d{1,2})\s*$/.exec(before);
    if (lead) {
      week = lead[1]!;
      rest = rest.replace(before, ' ');
    }
    rest = rest.replace(/\b(?:week|wk)\.?\s*#?\s*(\d{1,2})\b/i, (_m, n: string) => { week = n; return ' '; });
    let location = '';
    rest = rest.replace(/\((home|away|neutral|h|a|n)\)/i, (_m, w: string) => {
      location = { h: 'home', a: 'away', n: 'neutral' }[w.toLowerCase()[0]!]!;
      return ' ';
    });
    rest = rest.replace(/\b(home|away|neutral)\b/i, (_m, w: string) => { location ||= w.toLowerCase(); return ' '; });
    // "vs" and "at" count only as whole words ("Attleboro" keeps its name); "@" may touch the name.
    rest = rest.replace(/^[\s|,;:\-–—•·]*(?:(vs\.?|at)(?=\s)|@)\s*/i, (_m, w: string | undefined) => { location ||= w?.toLowerCase().startsWith('vs') ? 'home' : 'away'; return ''; });
    let opponent = rest.replace(/[|;]+/g, ' ').replace(/^[\s,:\-–—•·]+|[\s,:\-–—•·]+$/g, '').replace(/\s+/g, ' ');
    if (/^(bye|open( date)?)$/i.test(opponent)) opponent = 'Bye';
    if (!/[A-Za-z]{2}/.test(opponent)) { skipped++; continue; }
    const row = [week, d.iso, t?.hhmm ?? '', opponent, opponent === 'Bye' ? '' : location, kind];
    const key = row.join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
    yearAssumed ||= d.yearAssumed;
  }
  if (skipped > 0) warnings.push(`${skipped} line${skipped === 1 ? '' : 's'} with a date but no opponent ${skipped === 1 ? 'was' : 'were'} skipped.`);
  if (yearAssumed) warnings.push(`Some dates had no year; the season's year (${seasonStartsOn.slice(0, 4)}) was assumed. Check them in the preview.`);
  return { rows, warnings };
}

async function pdfToCsv(bytes: Buffer, seasonStartsOn: string, warnings: string[]): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'fos-schedule-'));
  try {
    const file = join(dir, 'schedule.pdf');
    writeFileSync(file, bytes);
    let result;
    try {
      result = await extractDocument(file, join(dir, 'out'), { ocr: 'off', renderDpi: 72, signal: AbortSignal.timeout(90_000) });
    } catch (e) {
      if (e instanceof DocumentError) throw new ScheduleFileError(e.message);
      if (e instanceof Error && e.name === 'TimeoutError') throw new ScheduleFileError('Reading the PDF took too long. Try an Excel or CSV export instead.');
      throw e;
    }
    if (result.pageCount > MAX_PDF_PAGES) throw new ScheduleFileError(`The PDF has ${result.pageCount} pages; schedules longer than ${MAX_PDF_PAGES} pages are not read.`);
    const lines = result.pages.flatMap((p) => (p.text ?? '').split(/\r?\n/));
    if (lines.every((l) => l.trim() === '')) {
      throw new ScheduleFileError('This PDF has no text layer (it looks like a scan or a picture of a schedule), so it cannot be read reliably. Export the schedule as an Excel or CSV file from the original program and import that instead.');
    }
    for (const w of result.warnings.slice(0, 3)) warnings.push(w);
    const parsed = pdfLinesToRows(lines, seasonStartsOn);
    warnings.push(...parsed.warnings);
    if (parsed.rows.length === 0) {
      throw new ScheduleFileError('No schedule rows were found in the PDF. Each game needs a date and an opponent on the same line; try an Excel or CSV export.');
    }
    warnings.push('PDF schedules are read on a best-effort basis: check every row below before applying.');
    return toCsv([['Week', 'Date', 'Time', 'Opponent', 'Location', 'Type'], ...parsed.rows]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- entry point -------------------------------------------------------------------------------------

export async function readScheduleFile(bytes: Buffer, filename: string, ctx: { seasonStartsOn: string }): Promise<ScheduleFileResult> {
  const ext = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1]?.toLowerCase() ?? '';
  const warnings: string[] = [];
  let source: ScheduleFileResult['source'];
  let csv: string;
  if (ext === 'xls') {
    throw new ScheduleFileError('Old .xls files are not supported. Open the file in Excel, choose Save As, and pick .xlsx or CSV.');
  } else if (ext === 'xlsx') {
    if (bytes.subarray(0, 2).toString('latin1') !== 'PK') throw new ScheduleFileError('This file is named .xlsx but is not an Excel workbook.');
    source = 'xlsx';
    csv = xlsxToCsv(bytes, ctx.seasonStartsOn, warnings);
  } else if (ext === 'pdf') {
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ScheduleFileError('This file is named .pdf but is not a PDF.');
    source = 'pdf';
    csv = await pdfToCsv(bytes, ctx.seasonStartsOn, warnings);
  } else if (ext === 'csv') {
    if (bytes.includes(0)) throw new ScheduleFileError('This file is named .csv but contains binary data.');
    source = 'csv';
    csv = bytes.toString('utf8').replace(/^﻿/, '');
  } else {
    throw new ScheduleFileError(`Unsupported file type${ext ? ` ".${ext}"` : ''}. Use .xlsx, .pdf or .csv.`);
  }
  if (csv.length > MAX_CSV_CHARS) throw new ScheduleFileError('The schedule has too much data to read.');
  return { csv, source, warnings };
}
