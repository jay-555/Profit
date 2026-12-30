import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

/** One sheet of an Excel workbook, as the text of its cells. */
export interface WorkbookSheet {
  name: string;
  rows: string[][];
}

export interface SheetToWrite {
  name: string;
  /** The first row holds the column names. */
  rows: (string | number | null)[][];
  /** Column widths in characters; 14 when left out. */
  widths?: number[];
  /** Columns, counted from 0, that offer a list to choose from. */
  choices?: { column: number; values: string[] }[];
}

const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
/** A menu of a few thousand dishes unpacks to a few MB; a file made to fill the memory stops here. */
const MOST_BYTES = 60 * 1024 * 1024;

function parseXml(text: string): Document {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) throw new Error('Unreadable workbook.');
  return document;
}

/** Turns "BC12" into column 54, counted from 0. */
function columnOf(reference: string): number {
  let column = 0;
  for (const letter of reference.replace(/[^A-Z]/g, '')) column = column * 26 + letter.charCodeAt(0) - 64;
  return column - 1;
}

function columnName(column: number): string {
  let name = '';
  for (let left = column + 1; left > 0; left = Math.floor((left - 1) / 26)) name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  return name;
}

/** All the text inside an element, leaving out the reading hints that Excel keeps for Japanese. */
function textOf(element: Element): string {
  return [...element.getElementsByTagNameNS('*', 't')]
    .filter((part) => (part.parentNode as Element).localName !== 'rPh')
    .map((part) => part.textContent ?? '')
    .join('');
}

/** Excel stores 19.99 as 19.989999999999998. */
function plainNumber(text: string): string {
  const value = Number(text);
  return text && Number.isFinite(value) ? String(Number(value.toPrecision(15))) : text;
}

/** Reads the cells of an .xlsx workbook. Throws when the file is not one. */
export function readWorkbook(bytes: Uint8Array): WorkbookSheet[] {
  let unpacked = 0;
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (!/\.(xml|rels)$/.test(file.name)) return false;
      unpacked += file.originalSize;
      if (unpacked > MOST_BYTES) throw new Error('The workbook is too large.');
      return true;
    }
  });
  const open = (path: string) => {
    if (!files[path]) throw new Error('Unreadable workbook.');
    return parseXml(strFromU8(files[path]));
  };
  const strings = files['xl/sharedStrings.xml']
    ? [...open('xl/sharedStrings.xml').getElementsByTagNameNS('*', 'si')].map(textOf)
    : [];
  const targets = new Map([...open('xl/_rels/workbook.xml.rels').getElementsByTagNameNS('*', 'Relationship')]
    .map((each) => [each.getAttribute('Id'), each.getAttribute('Target') ?? '']));
  return [...open('xl/workbook.xml').getElementsByTagNameNS('*', 'sheet')]
    .map((sheet) => ({ name: sheet.getAttribute('name') ?? '', target: targets.get(sheet.getAttributeNS(RELATIONSHIPS, 'id')) ?? '' }))
    .filter(({ target }) => target.includes('worksheets/'))
    .map(({ name, target }) => ({
      name,
      rows: readRows(open(target.startsWith('/') ? target.slice(1) : `xl/${target}`), strings)
    }));
}

function readRows(sheet: Document, strings: string[]): string[][] {
  const rows: string[][] = [];
  for (const row of sheet.getElementsByTagNameNS('*', 'row')) {
    const at = Number(row.getAttribute('r')) - 1;
    const cells: string[] = [];
    for (const cell of row.getElementsByTagNameNS('*', 'c')) {
      const reference = cell.getAttribute('r');
      const value = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      const text = type === 's' ? (strings[Number(value)] ?? '')
        : type === 'inlineStr' ? textOf(cell)
        : type === 'b' ? (value === '1' ? 'yes' : 'no')
        : type === 'str' || type === 'e' ? value
        : plainNumber(value);
      cells[reference ? columnOf(reference) : cells.length] = text.trim();
    }
    // Rows and cells that are empty are left out of the file, but line numbers must still match what Excel shows.
    rows[Number.isInteger(at) && at >= 0 ? at : rows.length] = Array.from(cells, (text) => text ?? '');
  }
  return Array.from(rows, (row) => row ?? []);
}

function escapeXml(text: string): string {
  // Characters that XML cannot hold would make Excel refuse the file.
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sheetXml(sheet: SheetToWrite): string {
  const columns = Math.max(...sheet.rows.map((row) => row.length));
  const widths = Array.from({ length: columns }, (_, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${sheet.widths?.[i] ?? 14}" customWidth="1"/>`).join('');
  const rows = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
    const at = `r="${columnName(c)}${r + 1}"${r === 0 ? ' s="1"' : ''}`;
    if (value === null || value === '') return '';
    return typeof value === 'number'
      ? `<c ${at}><v>${value}</v></c>`
      : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const choices = (sheet.choices ?? []).map(({ column, values }) => {
    const letter = columnName(column);
    return `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${letter}2:${letter}5000"><formula1>${escapeXml(`"${values.join(',')}"`)}</formula1></dataValidation>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${MAIN}">` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${widths}</cols><sheetData>${rows}</sheetData>` +
    (choices.length > 0 ? `<dataValidations count="${choices.length}">${choices.join('')}</dataValidations>` : '') + '</worksheet>';
}

/** Makes an .xlsx workbook with a bold first row that stays in view. */
export function writeWorkbook(sheets: SheetToWrite[]): Uint8Array<ArrayBuffer> {
  const xml = (text: string) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${text}`);
  const packages = 'http://schemas.openxmlformats.org/package/2006';
  const spreadsheet = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': xml(`<Types xmlns="${packages}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${spreadsheet}.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="${spreadsheet}.styles+xml"/>` +
      sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${spreadsheet}.worksheet+xml"/>`).join('') + '</Types>'),
    '_rels/.rels': xml(`<Relationships xmlns="${packages}/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': xml(`<workbook xmlns="${MAIN}" xmlns:r="${RELATIONSHIPS}"><sheets>` +
      sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': xml(`<Relationships xmlns="${packages}/relationships">` +
      sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELATIONSHIPS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="${RELATIONSHIPS}/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': xml(`<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
  };
  sheets.forEach((sheet, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(sheet))));
  return zipSync(files) as Uint8Array<ArrayBuffer>;
}

export function downloadFile(content: BlobPart, type: string, name: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export const WORKBOOK_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
