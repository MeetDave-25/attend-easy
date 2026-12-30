import * as XLSX from 'xlsx';
import type { SheetModel } from './collegeSheet';
import type { WeekModel } from './weeklySheet';

/**
 * Excel versions of the weekly grid and the daily timetable, laid out and coloured like the PDF / image.
 * The free `xlsx` library cannot write colours or borders, so the few XML files of the workbook are
 * written here and only zipped with it.
 */
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const esc = (t: string) => t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const letter = (c: number): string => (c > 26 ? letter(Math.floor((c - 1) / 26)) : '') + String.fromCharCode(65 + ((c - 1) % 26));
const at = (r: number, c: number) => `${letter(c)}${r}`;

interface Style { size?: number; bold?: boolean; color?: string; bg?: string; border?: string; strike?: boolean; align?: 'left' | 'center' | 'right' }

/** One list of distinct fonts / fills / borders / cell formats, as Excel stores them. */
class Styles {
  private fonts = ['<font><sz val="10"/><name val="Arial"/></font>'];
  private fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  private formats = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private add(list: string[], xml: string) { const i = list.indexOf(xml); return i >= 0 ? i : list.push(xml) - 1; }
  id(s: Style) {
    const font = this.add(this.fonts, `<font>${s.bold === false ? '' : '<b/>'}${s.strike ? '<strike/>' : ''}<sz val="${s.size ?? 10}"/><color rgb="FF${s.color ?? '000000'}"/><name val="Arial"/><family val="2"/></font>`);
    const fill = s.bg ? this.add(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (n: string) => `<${n} style="thin"><color rgb="FF${s.border}"/></${n}>`;
    const border = s.border ? this.add(this.borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
    return this.add(this.formats, `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${s.align ?? 'center'}" vertical="center" wrapText="1"/></xf>`);
  }
  xml() {
    const list = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
    return `${HEAD}<styleSheet xmlns="${MAIN}">${list('fonts', this.fonts)}${list('fills', this.fills)}${list('borders', this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', this.formats)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

class Sheet {
  widths = new Map<number, number>();
  heights = new Map<number, number>();
  freeze?: { cols: number; rows: number };
  private cells = new Map<number, Map<number, { v?: string | number; s: number }>>();
  private merges: string[] = [];
  private lastCol = 1;
  constructor(readonly name: string, private styles: Styles) {}
  /** Writes a (merged) block; every cell of it gets the fill and border so merged edges stay visible. */
  put(r1: number, c1: number, r2: number, c2: number, value: string | number, style: Style = {}) {
    const s = this.styles.id(style);
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) {
      if (!this.cells.has(r)) this.cells.set(r, new Map());
      this.cells.get(r)!.set(c, r === r1 && c === c1 ? { v: value, s } : { s });
      this.lastCol = Math.max(this.lastCol, c);
    }
    if (r2 > r1 || c2 > c1) this.merges.push(`${at(r1, c1)}:${at(r2, c2)}`);
  }
  get area() { return `$A$1:$${letter(this.lastCol)}$${Math.max(...this.cells.keys())}`; }
  xml(selected: boolean) {
    const rows = [...this.cells].sort((a, b) => a[0] - b[0]).map(([r, cols]) => {
      const h = this.heights.get(r);
      return `<row r="${r}"${h ? ` ht="${h}" customHeight="1"` : ''}>${[...cols].sort((a, b) => a[0] - b[0]).map(([c, x]) =>
        x.v === undefined || x.v === '' ? `<c r="${at(r, c)}" s="${x.s}"/>`
          : typeof x.v === 'number' ? `<c r="${at(r, c)}" s="${x.s}"><v>${x.v}</v></c>`
            : `<c r="${at(r, c)}" s="${x.s}" t="inlineStr"><is><t xml:space="preserve">${esc(x.v)}</t></is></c>`).join('')}</row>`;
    }).join('');
    const pane = this.freeze ? `<pane xSplit="${this.freeze.cols}" ySplit="${this.freeze.rows}" topLeftCell="${at(this.freeze.rows + 1, this.freeze.cols + 1)}" activePane="bottomRight" state="frozen"/>` : '';
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0"${selected ? ' tabSelected="1"' : ''} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + `<cols>${[...this.widths].sort((a, b) => a[0] - b[0]).map(([c, w]) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>`
      + (this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + '<printOptions horizontalCentered="1"/><pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.1" footer="0.1"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="1"/></worksheet>';
  }
}

const workbook = (sheets: Sheet[], styles: Styles, active = 0): Blob => {
  const zip = XLSX.CFB.utils.cfb_new();
  const add = (path: string, xml: string) => XLSX.CFB.utils.cfb_add(zip, path, new TextEncoder().encode(xml) as never);
  const ids = sheets.map((_, i) => i + 1);
  add('/[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${ids.map(i => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('/_rels/.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('/xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="${active}"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${sheets.map((s, i) => `<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${esc(s.name)}'!${s.area}</definedName>`).join('')}</definedNames></workbook>`);
  add('/xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${ids.map(i => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${ids.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  sheets.forEach((s, i) => add(`/xl/worksheets/sheet${i + 1}.xml`, s.xml(i === active)));
  add('/xl/styles.xml', styles.xml());
  const bytes = XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' } as never) as ArrayLike<number>;
  return new Blob([Uint8Array.from(bytes)], { type: MIME });
};
const BLACK = '000000';

export const weekExcel = (m: WeekModel): Blob => {
  const styles = new Styles();
  const ws = new Sheet('Weekly grid', styles);
  ws.freeze = { cols: 2, rows: 5 };
  const classes = m.semesters.reduce((n, s) => n + s.divisions.length, 0);
  const dayStart = (d: number) => 3 + d * (classes + 1); // one narrow dark column between days
  const last = dayStart(m.days.length - 1) + classes - 1;
  const bottom = 5 + m.rows.length;
  ws.widths.set(1, 9); ws.widths.set(2, 4);
  ws.put(1, 1, 1, last, m.title, { size: 16, color: '17365D' });
  ws.put(2, 1, 2, last, m.subtitle, { size: 14, color: '17365D' });
  ws.heights.set(1, 24); ws.heights.set(2, 22);
  ws.put(3, 1, 5, 1, 'Time', { border: BLACK });
  ws.put(3, 2, 5, 2, 'Lec', { size: 8, border: BLACK });
  m.rows.forEach((r, i) => {
    ws.heights.set(6 + i, 78);
    ws.put(6 + i, 1, 6 + i, 1, r.time.replace('-', '-\n'), { border: BLACK });
    ws.put(6 + i, 2, 6 + i, 2, r.lecture, { border: BLACK });
  });
  m.days.forEach((day, d) => {
    const x = dayStart(d);
    for (let c = 0; c < classes; c++) ws.widths.set(x + c, 11);
    ws.put(3, x, 3, x + classes - 1, day, { size: 11, border: BLACK });
    let c = x;
    for (const s of m.semesters) {
      ws.put(4, c, 4, c + s.divisions.length - 1, `sem ${s.number}`, { border: BLACK });
      s.divisions.forEach((name, i) => ws.put(5, c + i, 5, c + i, name, { border: BLACK }));
      c += s.divisions.length;
    }
    m.rows.forEach((r, i) => {
      let at = x;
      for (const cell of r.cells[d]) {
        ws.put(6 + i, at, 6 + i, at + cell.span - 1, cell.lines.join('\n'), { size: 9, border: BLACK, bg: cell.exam ? 'FFF3DC' : cell.practical ? 'D9D9D9' : undefined });
        at += cell.span;
      }
    });
    if (d < m.days.length - 1) {
      const bar = x + classes;
      ws.widths.set(bar, 1.4);
      for (let r = 3; r <= bottom; r++) ws.put(r, bar, r, bar, '', { bg: '444444' });
    }
  });
  ws.put(bottom + 2, 1, bottom + 2, last, m.footer, { size: 8, bold: false, color: '555555' });
  return workbook([ws], styles);
};

/** One tab per day; `active` is the tab shown when the file opens. */
export const dailyExcel = (sheets: SheetModel[], active = 0): Blob => {
  const styles = new Styles();
  const out: Sheet[] = [];
  const LINE = '5F86AD';
  for (const m of sheets) {
    const ws = new Sheet(m.dateLabel.split(',')[0], styles);
    out.push(ws);
    const classes = Math.max(1, m.semesters.reduce((n, s) => n + s.divisions.length, 0));
    const last = 1 + classes;
    const split = Math.max(2, last - 1); // title on the left, date on the right
    ws.widths.set(1, 24);
    for (let c = 2; c <= last; c++) ws.widths.set(c, 23);
    const head = { bg: '0A3A73', color: 'FFFFFF' };
    ws.put(1, 1, 1, split - 1, m.college, { ...head, size: 17, align: 'left' });
    ws.put(1, split, 1, last, 'Class Timetable', { ...head, size: 17, align: 'right' });
    ws.put(2, 1, 2, split - 1, `${m.programme} Programme`, { ...head, size: 12, bold: false, align: 'left' });
    ws.put(2, split, 2, last, m.dateLabel, { ...head, size: 12, align: 'right' });
    ws.heights.set(1, 32); ws.heights.set(2, 24); ws.heights.set(3, 18);
    if (m.holiday) ws.put(3, 1, 3, last, `Holiday – ${m.holiday}`, { color: 'B3182C' });
    ws.put(4, 1, 4, 1, 'TIME SLOT', { bg: '052453', color: 'FFFFFF', size: 12, border: LINE });
    ws.put(5, 1, 5, 1, '', { bg: 'DFEAF7', border: LINE });
    ws.heights.set(4, 28); ws.heights.set(5, 24);
    let c = 2;
    for (const s of m.semesters) {
      ws.put(4, c, 4, c + s.divisions.length - 1, `SEM ${s.number}`, { ...head, size: 14, border: 'FFFFFF' });
      s.divisions.forEach((name, i) => ws.put(5, c + i, 5, c + i, `${m.programme} – SEM ${s.number}${s.divisions.length > 1 ? ` (${name})` : ''}`, { bg: 'D3E5FD', size: 11, border: LINE }));
      c += s.divisions.length;
    }
    m.rows.forEach((r, i) => {
      const y = 6 + i;
      ws.heights.set(y, 42);
      if (r.kind === 'break') {
        ws.put(y, 1, y, 1, `BREAK\n${r.minutes} Minutes`, { bg: 'FEECD8', size: 11, border: LINE });
        ws.put(y, 2, y, last, `BREAK (${r.minutes} MINUTES)\n${r.time}`, { bg: 'FEECD8', size: 13, border: LINE });
        return;
      }
      ws.put(y, 1, y, 1, `${r.label}\n${r.time}`, { bg: 'DFEAF7', size: 11, border: LINE });
      r.cells.forEach((cell, k) => ws.put(y, 2 + k, y, 2 + k, cell.cancelled ? `${cell.text}\n(Cancelled)` : cell.text,
        { size: 13, border: LINE, bg: cell.exam ? 'FFF3DC' : undefined, color: cell.cancelled ? '8A93A3' : cell.exam ? '9A5B00' : '0B0F1A', strike: cell.cancelled }));
    });
    if (m.rows.length === 0) ws.put(6, 1, 6, last, 'No lectures on this day', { color: '55617A', border: LINE });
  }
  return workbook(out, styles, active);
};
