// Xuất điểm ra file Excel (.xlsx), mỗi lớp 1 sheet, cột giống bản Google Sheets.
// .xlsx là file zip chứa XML; ở đây ghi zip không nén nên không cần thư viện ngoài.

const COLS = [ // [tiêu đề, độ rộng, kiểu (chỉ số trong cellXfs), giá trị]
  ['SBD', 10, 0, (r) => r.sbd],
  ['Khối', 7, 0, (r) => r.khoi],
  ['Lớp', 7, 0, (r) => r.lop],
  ['STT', 7, 0, (r) => r.stt],
  ['Mã đề', 8, 0, (r) => r.made],
  ['Điểm P.I', 10, 2, (r) => r.p1Score],
  ['Điểm P.II', 10, 2, (r) => r.p2Score],
  ['Tổng điểm', 11, 2, (r) => r.total],
  ['Số câu đúng P.I', 16, 0, (r) => r.p1Correct],
  ['Bài làm P.I', 30, 0, (r) => r.p1Answers],
  ['Bài làm P.II', 24, 0, (r) => r.p2Answers],
  ['Thời gian chấm', 20, 3, (r) => excelDate(new Date(r.time))],
];
const HEADER_STYLE = 1;

/** Tên đợt + thời điểm → tên file không dấu, vd "Diem_Giua_ky_1_2026-12-23_0930.xlsx" */
export function fileName(examName, d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const slug = examName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `${['Diem', slug].filter(Boolean).join('_')}_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.xlsx`;
}

/** Ngày giờ địa phương → số ngày của Excel */
const excelDate = (d) => (d.getTime() - d.getTimezoneOffset() * 60000) / 86400000 + 25569;

/** Lịch sử (mới trước) → [{ name: '11-03', records }]. Mỗi SBD chỉ giữ lần chấm mới nhất. */
export function groupByClass(history) {
  const seen = new Set(), classes = new Map();
  for (const r of history) {
    if (seen.has(r.sbd)) continue;
    seen.add(r.sbd);
    const name = `${r.khoi}-${r.lop}`;
    if (!classes.has(name)) classes.set(name, []);
    classes.get(name).push(r);
  }
  return [...classes].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, records]) => ({ name, records: records.sort((a, b) => a.stt.localeCompare(b.stt)) }));
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

function cell(col, row, v, style) {
  const ref = String.fromCharCode(65 + col) + row;
  // Chữ giữ nguyên số 0 ở đầu (SBD, lớp, STT, mã đề)
  return typeof v === 'number'
    ? `<c r="${ref}" s="${style}"><v>${v}</v></c>`
    : `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`;
}

function sheetXml(records) {
  const rows = [COLS.map(([title], c) => cell(c, 1, title, HEADER_STYLE)),
    ...records.map((r, i) => COLS.map(([, , style, get], c) => cell(c, i + 2, get(r), style)))];
  return `${XML}<worksheet xmlns="${NS}">`
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${COLS.map(([, w], i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
    + `<sheetData>${rows.map((cs, i) => `<row r="${i + 1}">${cs.join('')}</row>`).join('')}</sheetData></worksheet>`;
}

const STYLES = `${XML}<styleSheet xmlns="${NS}">`
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm:ss"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE8F0FE"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="4">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
  + '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '</cellXfs></styleSheet>';

/** Lịch sử chấm → nội dung file .xlsx (Uint8Array) */
export function buildXlsx(history) {
  const sheets = groupByClass(history);
  if (!sheets.length) throw new Error('Chưa có phiếu nào để xuất');
  const n = sheets.length;
  return zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${PKG}/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + `<Override PartName="/xl/workbook.xml" ContentType="${CT}.sheet.main+xml"/>`
      + `<Override PartName="/xl/styles.xml" ContentType="${CT}.styles+xml"/>`
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT}.worksheet+xml"/>`).join('')
      + '</Types>'],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PKG}/relationships">`
      + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>`
      + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${PKG}/relationships">`
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.records)]),
  ]);
}

// ---------- zip (không nén) ----------
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(b) {
  let c = ~0;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

function zip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  // fields: [số byte, giá trị], little-endian
  const pack = (fields) => Uint8Array.from(fields.flatMap(([size, v]) => Array.from({ length: size }, (_, i) => (v >>> (8 * i)) & 255)));
  for (const [path, text] of files) {
    const name = enc.encode(path), data = enc.encode(text);
    // phiên bản, cờ UTF-8, không nén, giờ, ngày (01/01/1980), crc, 2 kích thước, độ dài tên, extra
    const common = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const local = pack([[4, 0x04034b50], ...common]);
    parts.push(local, name, data);
    central.push(pack([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += local.length + name.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]);
  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const p of [...parts, ...central, end]) { out.set(p, at); at += p.length; }
  return out;
}
