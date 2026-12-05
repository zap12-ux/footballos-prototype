// Builds the three schedule fixtures from expected.json (fictional teams only). Run from the repo root:
//   node fixtures/schedules/build.mjs
// Uses only pdf-lib and @napi-rs/canvas (already dev dependencies) plus node:zlib. Output is deterministic.
import { crc32, deflateRawSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';

const here = dirname(fileURLToPath(import.meta.url));
const exp = JSON.parse(readFileSync(join(here, 'expected.json'), 'utf8'));
const rows = exp.rows;
const TITLE = exp.title;
const SUB = exp.subtitle;

const serial = (iso) => { const [y, m, d] = iso.split('-').map(Number); return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000; };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dateText = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${MON[m - 1]} ${d}`; };
const timeText = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const typeText = { regular: '', scrimmage: 'Scrimmage', bye: '' };
const siteText = (r) => (r.kind === 'bye' ? '' : r.location === 'home' ? 'Home' : 'Away');
const oppText = (r) => (r.kind === 'bye' ? 'BYE' : r.opponent);

// ---- (a) xlsx ----
function zip(files) {
  const parts = []; const central = []; let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nb = Buffer.from(name); const data = Buffer.from(text, 'utf8'); const comp = deflateRawSync(data); const crc = crc32(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(nb.length, 26);
    parts.push(l, nb, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, nb); offset += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central); const n = Object.keys(files).length; const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const strings = [];
const sidx = (s) => { let i = strings.indexOf(s); if (i < 0) { strings.push(s); i = strings.length - 1; } return i; };
const L = 'ABCDEFG';
const S = (s) => ({ s });
const N = (n, style = 0) => ({ n, style });
const header = ['Week', 'Date', 'Time', 'Opponent', 'Home/Away', 'Type', 'Notes'];
const sheet = [
  [S(TITLE)], [S(SUB)], [], header.map(S),
  ...rows.map((r) => [
    r.week ? N(r.week) : null,
    N(serial(r.date), 1),
    r.time ? (r.timeAsText ? S(timeText(r.time)) : N((Number(r.time.slice(0, 2)) * 60 + Number(r.time.slice(3))) / 1440, 2)) : null,
    S(oppText(r)), r.kind === 'bye' ? null : S(siteText(r)), typeText[r.kind] ? S(typeText[r.kind]) : null, r.notes ? S(r.notes) : null,
  ]),
  [], [S('Schedule subject to change. Contact the athletic office for updates.')],
];
const sheetXml = sheet.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
  if (!c) return '';
  const ref = `${L[ci]}${ri + 1}`;
  return 's' in c ? `<c r="${ref}" t="s"><v>${sidx(c.s)}</v></c>` : `<c r="${ref}" s="${c.style}"><v>${c.n}</v></c>`;
}).join('')}</row>`).join('');
const xlsx = zip({
  '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
  'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets><sheet name="Varsity Football" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/styles.xml': '<styleSheet><numFmts count="2"><numFmt numFmtId="164" formatCode="h:mm\\ AM/PM"/><numFmt numFmtId="166" formatCode="ddd\\,\\ mmm\\ d"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="166"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheetXml}</sheetData><mergeCells count="3"><mergeCell ref="A1:G1"/><mergeCell ref="A2:G2"/><mergeCell ref="A${sheet.length}:G${sheet.length}"/></mergeCells></worksheet>`,
  'xl/sharedStrings.xml': `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join('')}</sst>`,
});
writeFileSync(join(here, 'season-schedule.xlsx'), xlsx);

// ---- (b) text-layer pdf ----
const pdfLines = rows.map((r) => [r.week ? String(r.week) : '', dateText(r.date), r.time ? timeText(r.time) : '', oppText(r), siteText(r), typeText[r.kind]]);
async function textPdf() {
  const doc = await PDFDocument.create();
  doc.setCreationDate(new Date('2026-01-01T00:00:00Z')); doc.setModificationDate(new Date('2026-01-01T00:00:00Z'));
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText(TITLE, { x: 54, y: 730, size: 16, font: bold });
  page.drawText(SUB, { x: 54, y: 710, size: 10, font });
  const xs = [54, 100, 210, 290, 450, 510];
  ['Wk', 'Date', 'Time', 'Opponent', 'Site', 'Type'].forEach((h, i) => page.drawText(h, { x: xs[i], y: 670, size: 10, font: bold }));
  pdfLines.forEach((cols, ri) => cols.forEach((c, i) => c && page.drawText(c, { x: xs[i], y: 645 - ri * 22, size: 10, font })));
  page.drawText('Schedule subject to change. Contact the athletic office for updates.', { x: 54, y: 645 - pdfLines.length * 22 - 20, size: 8, font });
  return Buffer.from(await doc.save());
}
writeFileSync(join(here, 'season-schedule.pdf'), await textPdf());

// ---- (c) image-only "scanned" pdf: the same page drawn onto a canvas, then wrapped as a PNG-only PDF ----
const SC = 2; const cv = createCanvas(612 * SC, 792 * SC); const g = cv.getContext('2d');
g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = '#111'; g.scale(SC, SC);
g.font = 'bold 16px sans-serif'; g.fillText(TITLE, 54, 792 - 730);
g.font = '10px sans-serif'; g.fillText(SUB, 54, 792 - 710);
const xs = [54, 100, 210, 290, 450, 510];
g.font = 'bold 10px sans-serif'; ['Wk', 'Date', 'Time', 'Opponent', 'Site', 'Type'].forEach((h, i) => g.fillText(h, xs[i], 792 - 670));
g.font = '10px sans-serif'; pdfLines.forEach((cols, ri) => cols.forEach((c, i) => c && g.fillText(c, xs[i], 792 - (645 - ri * 22))));
const png = cv.toBuffer('image/png');
const sdoc = await PDFDocument.create();
sdoc.setCreationDate(new Date('2026-01-01T00:00:00Z')); sdoc.setModificationDate(new Date('2026-01-01T00:00:00Z'));
const sp = sdoc.addPage([612, 792]); const img = await sdoc.embedPng(png);
sp.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
writeFileSync(join(here, 'season-schedule-scan.pdf'), Buffer.from(await sdoc.save()));
console.log('wrote 3 fixtures in', here);
