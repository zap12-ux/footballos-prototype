import { inflateRawSync } from 'node:zlib';

/**
 * Minimal `.xlsx` reader for schedule files: opens the zip, finds the first worksheet that has data and returns it
 * as a grid of text cells. It needs no dependency (Node's zlib inflates the entries) and is deliberately narrow:
 * values only (no formulas are evaluated, merged cells are not expanded), dates and times are converted to text
 * (`YYYY-MM-DD`, `HH:MM`). Old `.xls` (binary) files are not supported.
 */

export class XlsxError extends Error {}

const MAX_ENTRIES = 500;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 2000;
const MAX_COLS = 60;

export type XlsxCell = { text: string; /** HH:MM carried by a date-time cell, when it has one. */ time?: string };
export type XlsxSheet = { name: string; rows: XlsxCell[][] };

// --- zip -------------------------------------------------------------------------------------------

type ZipEntry = { name: string; method: number; compressed: number; size: number; offset: number };

function readZipDirectory(buf: Buffer): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new XlsxError('This does not look like an .xlsx file (no zip directory found).');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || p === 0xffffffff) throw new XlsxError('Zip64 workbooks are not supported.');
  if (count > MAX_ENTRIES) throw new XlsxError(`The workbook has too many parts (${count}).`);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new XlsxError('The workbook is damaged (bad zip directory).');
    const flags = buf.readUInt16LE(p + 8);
    if (flags & 1) throw new XlsxError('Password-protected workbooks are not supported.');
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    entries.push({
      name: buf.toString('utf8', p + 46, p + 46 + nameLen),
      method: buf.readUInt16LE(p + 10),
      compressed: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf: Buffer, e: ZipEntry): Buffer {
  if (e.size > MAX_ENTRY_BYTES) throw new XlsxError('A part of the workbook is too large to read.');
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw new XlsxError('The workbook is damaged (bad zip entry).');
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const raw = buf.subarray(start, start + e.compressed);
  if (e.method === 0) return raw;
  if (e.method !== 8) throw new XlsxError('The workbook uses an unsupported compression method.');
  try {
    return inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES });
  } catch {
    throw new XlsxError('A part of the workbook could not be decompressed.');
  }
}

// --- xml helpers -----------------------------------------------------------------------------------

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e] ?? '';
  });
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? decodeEntities(m[1]!) : undefined;
}

/** Concatenates the `<t>` runs of a rich-text item, ignoring phonetic hints. */
function textOf(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of clean.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) out += m[1]!;
  return decodeEntities(out);
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map((m) => textOf(m[1] ?? ''));
}

type StyleKind = 'date' | 'time' | 'datetime' | 'other';

const BUILTIN_STYLE_KIND: Record<number, StyleKind> = {
  14: 'date', 15: 'date', 16: 'date', 17: 'date', 18: 'time', 19: 'time', 20: 'time', 21: 'time', 22: 'datetime',
  45: 'time', 46: 'time', 47: 'time',
};

function kindOfFormatCode(code: string): StyleKind {
  const clean = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  const date = /[yd]/i.test(clean);
  const time = /h|s|am\/pm/i.test(clean);
  return date && time ? 'datetime' : date ? 'date' : time ? 'time' : 'other';
}

/** Per cell-style index: is the number a date, a time, both, or a plain number? */
function parseStyleKinds(xml: string | undefined): StyleKind[] {
  if (!xml) return [];
  const custom = new Map<number, StyleKind>();
  for (const m of xml.matchAll(/<numFmt\b([^>]*?)\/?>/g)) {
    const id = Number(attr(m[1]!, 'numFmtId'));
    const code = attr(m[1]!, 'formatCode');
    if (Number.isInteger(id) && code !== undefined) custom.set(id, kindOfFormatCode(code));
  }
  const block = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  return [...block.matchAll(/<xf\b([^>]*?)\/?>/g)].map((m) => {
    const id = Number(attr(m[1]!, 'numFmtId') ?? 0);
    return custom.get(id) ?? BUILTIN_STYLE_KIND[id] ?? 'other';
  });
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function serialToParts(serial: number, date1904: boolean): { date: string; time: string | null } {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const day = Math.floor(serial);
  const d = new Date(epoch + day * 86_400_000);
  const minutes = Math.round((serial - day) * 1440);
  const time = minutes > 0 ? `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}` : null;
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time };
}

function colIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml: string, shared: string[], styles: StyleKind[], date1904: boolean): XlsxCell[][] {
  const grid = new Map<number, Map<number, XlsxCell>>();
  let maxRow = -1;
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const tag = m[1]!;
    const body = m[2] ?? '';
    const ref = attr(tag, 'r');
    if (!ref) continue;
    const row = Number(/\d+/.exec(ref)?.[0] ?? 0) - 1;
    const col = colIndex(ref);
    if (row < 0 || row >= MAX_ROWS || col < 0 || col >= MAX_COLS) continue;
    const type = attr(tag, 't');
    const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
    let cell: XlsxCell | null = null;
    if (type === 'inlineStr') cell = { text: textOf(/<is\b[^>]*>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? '') };
    else if (raw === undefined) cell = null;
    else if (type === 's') cell = { text: shared[Number(raw)] ?? '' };
    else if (type === 'str') cell = { text: decodeEntities(raw) };
    else if (type === 'b') cell = { text: raw === '1' ? 'TRUE' : 'FALSE' };
    else if (type === 'e') cell = { text: '' };
    else if (type === 'd') cell = { text: decodeEntities(raw).slice(0, 10) };
    else {
      const n = Number(raw);
      const kind = styles[Number(attr(tag, 's') ?? 0)] ?? 'other';
      if (Number.isFinite(n) && kind !== 'other') {
        const parts = serialToParts(n, date1904);
        if (kind === 'time') cell = { text: parts.time ?? '00:00' };
        else cell = parts.time ? { text: parts.date, time: parts.time } : { text: parts.date };
      } else cell = { text: decodeEntities(raw) };
    }
    if (!cell || (cell.text === '' && !cell.time)) continue;
    if (!grid.has(row)) grid.set(row, new Map());
    grid.get(row)!.set(col, cell);
    if (row > maxRow) maxRow = row;
  }
  const rows: XlsxCell[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const cells = grid.get(r);
    if (!cells) { rows.push([]); continue; }
    const width = Math.max(...cells.keys()) + 1;
    rows.push(Array.from({ length: width }, (_v, c) => cells.get(c) ?? { text: '' }));
  }
  return rows;
}

const normalizePath = (target: string): string => (target.startsWith('/') ? target.slice(1) : `xl/${target}`).replace(/\/\.\//g, '/');

/**
 * Reads the first non-empty worksheet. `sheets` lists every sheet's name so callers can say which one was used.
 */
export function readXlsx(buf: Buffer): { sheet: XlsxSheet; sheetNames: string[] } {
  if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new XlsxError('This does not look like an .xlsx file.');
  const entries = readZipDirectory(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const read = (name: string): string | undefined => {
    const e = byName.get(name);
    return e ? readEntry(buf, e).toString('utf8') : undefined;
  };
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new XlsxError('This does not look like an Excel workbook (xl/workbook.xml is missing).');
  const date1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(workbook);
  const rels = new Map<string, string>();
  for (const m of (read('xl/_rels/workbook.xml.rels') ?? '').matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attr(m[1]!, 'Id');
    const target = attr(m[1]!, 'Target');
    if (id && target) rels.set(id, normalizePath(target));
  }
  const sheets = [...workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)]
    .map((m) => ({ name: attr(m[1]!, 'name') ?? 'Sheet', state: attr(m[1]!, 'state'), path: rels.get(attr(m[1]!, 'r:id') ?? '') }))
    .filter((s) => s.path && s.state !== 'hidden' && s.state !== 'veryHidden');
  if (sheets.length === 0) throw new XlsxError('The workbook has no visible sheets.');
  const shared = parseSharedStrings(read('xl/sharedStrings.xml'));
  const styles = parseStyleKinds(read('xl/styles.xml'));
  for (const s of sheets) {
    const xml = read(s.path!);
    if (!xml) continue;
    const rows = parseSheet(xml, shared, styles, date1904);
    if (rows.filter((r) => r.some((c) => c.text !== '')).length >= 1) return { sheet: { name: s.name, rows }, sheetNames: sheets.map((x) => x.name) };
  }
  throw new XlsxError('The workbook has no cells with data.');
}
