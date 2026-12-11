import { ImportFileError, P, colName, readZip, textOf, xmlEscape, xmlUnescape, zip } from './question-import';

/**
 * A small multi-sheet XLSX writer and reader (PR-COURSE-T1). It builds on the ZIP/XML helpers of the Question Bank import: no new library, no network, no evaluation.
 *
 * Writing: every value is an inline string (so "007" stays "007"), a header row in a bold style, a frozen header, column widths, wrapped text, optional drop-down lists.
 * Reading: sheets are found by NAME (workbook.xml + its relationships), every cell keeps its row and column so a problem can be reported as `Sheet!B7`, and
 * anything that could run or fetch something is refused: formulas, macros, external links, data connections, encrypted or oversized parts.
 */
export const WORKBOOK_LIMITS = { maxBytes: 1024 * 1024, maxInflatedBytes: 24 * 1024 * 1024, maxSheets: 30, maxRowsPerSheet: 3000, maxColumns: 40, maxCellChars: 32_767 } as const;

export type CellStyle = 'header' | 'example' | 'normal' | 'note' | 'required';
export interface SheetColumn { width: number; /** Excel drop-down list (a closed set of values); rendered as a data validation on the data rows. */ list?: readonly string[] }
export interface SheetRow { cells: string[]; style?: CellStyle; /** Per-cell override, e.g. required headers. */ cellStyles?: Record<number, CellStyle> }
export interface SheetSpec { name: string; columns: SheetColumn[]; rows: SheetRow[]; /** Freeze the first row (and `freezeColumns` columns). */ freezeHeader?: boolean; freezeColumns?: number; validationRows?: number }

const STYLE_ID: Record<CellStyle, number> = { normal: 0, header: 1, example: 2, note: 3, required: 4 };
const STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><i/><sz val="11"/><color rgb="FF555555"/><name val="Calibri"/></font></fonts>'
  + '<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FF1F4E79"/><bgColor indexed="64"/></patternFill></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFEDEDED"/><bgColor indexed="64"/></patternFill></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFC00000"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="5">'
  + '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="49" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="49" fontId="2" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="49" fontId="1" fillId="5" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const cellRef = (col: number, row: number) => `${colName(col)}${row}`;
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const SHEET_NAME = /^[^[\]:*?/\\]{1,31}$/;

/** Control characters other than tab, LF and CR are not legal in XML 1.0: dropped so Excel never reports a damaged file. */
const xmlText = (s: string) => xmlEscape(s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, ''));

export function buildWorkbook(sheets: SheetSpec[]): Buffer {
  if (!sheets.length || sheets.length > WORKBOOK_LIMITS.maxSheets) throw new Error('A workbook needs between 1 and 30 sheets.');
  for (const s of sheets) if (!SHEET_NAME.test(s.name)) throw new Error(`Invalid sheet name "${s.name}".`);
  const sheetXml = (s: SheetSpec) => {
    const rows = s.rows.map((r, ri) => `<row r="${ri + 1}">${r.cells.map((c, ci) => c === '' && !(r.style && r.style !== 'normal') ? '' : `<c r="${cellRef(ci, ri + 1)}" s="${STYLE_ID[r.cellStyles?.[ci] ?? r.style ?? 'normal']}" t="inlineStr"><is><t xml:space="preserve">${xmlText(c)}</t></is></c>`).join('')}</row>`).join('');
    const cols = `<cols>${s.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1" style="0"/>`).join('')}</cols>`;
    const fc = s.freezeColumns ?? 0;
    const pane = s.freezeHeader ? `<sheetViews><sheetView workbookViewId="0"><pane ${fc ? `xSplit="${fc}" ` : ''}ySplit="1" topLeftCell="${colName(fc)}2" activePane="${fc ? 'bottomRight' : 'bottomLeft'}" state="frozen"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    const last = s.validationRows ?? 300;
    const lists = s.columns.map((c, i) => (c.list ? `<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Not an allowed value" error="Choose a value from the list." sqref="${colName(i)}2:${colName(i)}${last}"><formula1>"${xmlEscape(c.list.join(','))}"</formula1></dataValidation>` : '')).join('');
    const validations = lists ? `<dataValidations count="${s.columns.filter((c) => c.list).length}">${lists}</dataValidations>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet ${NS}>${pane}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${validations}</worksheet>`;
  };
  const entries = [
    { name: '[Content_Types].xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`) },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
    { name: 'xl/workbook.xml', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: Buffer.from(STYLES_XML) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(s)) })),
  ];
  return zip(entries);
}

// ---- reading ----
export interface ReadRow { /** 1-based row number in the sheet. */ n: number; /** Cell texts by 0-based column; missing cells are ''. */ cells: string[] }
export interface ReadSheet { name: string; rows: ReadRow[]; /** Cells that hold a formula or an error value (never evaluated). */ formulas: string[]; errorCells: string[] }
export interface ReadWorkbook { sheets: ReadSheet[]; byName: Map<string, ReadSheet> }

const FORBIDDEN_PARTS = /(^|\/)(vbaProject\.bin|externalLinks\/|connections\.xml|queryTables\/|embeddings\/|activeX\/)/i;

export function readWorkbook(buf: Buffer): ReadWorkbook {
  if (!buf.length) throw new ImportFileError('The file is empty.');
  if (buf.length > WORKBOOK_LIMITS.maxBytes) throw new ImportFileError(`The file is larger than ${WORKBOOK_LIMITS.maxBytes / 1024 / 1024} MB.`);
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) throw new ImportFileError('The file is not an .xlsx workbook. Download the course template and fill it in with Excel.');
  const forbidden: string[] = [];
  const parts = readZip(buf, /^(xl\/(workbook|sharedStrings)\.xml|xl\/worksheets\/[^/]+\.xml|xl\/_rels\/workbook\.xml\.rels)$/, (n) => { if (FORBIDDEN_PARTS.test(n)) forbidden.push(n); }, WORKBOOK_LIMITS.maxInflatedBytes);
  if (forbidden.length) throw new ImportFileError('The workbook contains macros, external links or embedded objects. Save it as a plain .xlsx workbook (no macros, no links) and upload again.');
  const workbook = parts.get('xl/workbook.xml')?.toString('utf8');
  const rels = parts.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (!workbook || !rels) throw new ImportFileError('The file is not a valid XLSX workbook.');
  if (/<\w*:?externalReference\b/.test(workbook)) throw new ImportFileError('The workbook links to other workbooks. External links are never followed.');
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = /\bId="([^"]*)"/.exec(m[1])?.[1]; const t = /\bTarget="([^"]*)"/.exec(m[1])?.[1]; const mode = /\bTargetMode="([^"]*)"/.exec(m[1])?.[1];
    if (id && t && mode !== 'External') target.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t}`);
  }
  const shared = [...(parts.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(new RegExp(`<${P}si>([\\s\\S]*?)<\\/${P}si>`, 'g'))].map((m) => textOf(m[1].replace(new RegExp(`<${P}rPh\\b[\\s\\S]*?<\\/${P}rPh>`, 'g'), '')));
  const sheets: ReadSheet[] = [];
  for (const m of workbook.matchAll(/<(?:[A-Za-z0-9]+:)?sheet\b([^>]*?)\/?>/g)) {
    const name = xmlUnescape(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? '');
    const rid = /\br:id="([^"]*)"/.exec(m[1])?.[1] ?? /\bid="([^"]*)"/.exec(m[1])?.[1];
    const path = rid ? target.get(rid) : undefined; const xml = path ? parts.get(path)?.toString('utf8') : undefined;
    if (!name || xml === undefined) throw new ImportFileError(`The sheet "${name || '?'}" could not be read.`);
    if (sheets.length >= WORKBOOK_LIMITS.maxSheets) throw new ImportFileError('The workbook has too many sheets.');
    sheets.push(readSheet(name, xml, shared));
  }
  if (!sheets.length) throw new ImportFileError('The workbook has no sheets.');
  return { sheets, byName: new Map(sheets.map((s) => [s.name, s])) };
}

function columnIndex(letters: string): number { let n = 0; for (const ch of letters) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; }

function readSheet(name: string, xml: string, shared: string[]): ReadSheet {
  const rows: ReadRow[] = []; const formulas: string[] = []; const errorCells: string[] = [];
  let seq = 0;
  for (const rm of xml.matchAll(new RegExp(`<${P}row\\b([^>]*)>([\\s\\S]*?)<\\/${P}row>`, 'g'))) {
    seq += 1;
    const declared = Number(/\br="(\d+)"/.exec(rm[1])?.[1]); const n = Number.isInteger(declared) && declared > 0 ? declared : seq; seq = n;
    if (n > WORKBOOK_LIMITS.maxRowsPerSheet + 1) throw new ImportFileError(`The sheet "${name}" has more than ${WORKBOOK_LIMITS.maxRowsPerSheet} rows.`);
    const cells: string[] = [];
    let next = 0;
    for (const cm of rm[2].matchAll(new RegExp(`<${P}c\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${P}c>)`, 'g'))) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(cm[1]); const type = /\bt="(\w+)"/.exec(cm[1])?.[1]; const body = cm[2] ?? '';
      const col = ref ? columnIndex(ref[1]) : next; next = col + 1;
      if (col >= WORKBOOK_LIMITS.maxColumns) { if (body.replace(/<[^>]+>/g, '').trim()) throw new ImportFileError(`The sheet "${name}" has data beyond column ${colName(WORKBOOK_LIMITS.maxColumns - 1)}.`); continue; }
      const at = `${name}!${colName(col)}${n}`;
      if (new RegExp(`<${P}f[\\s>/]`).test(body)) { formulas.push(at); continue; }
      let value = '';
      if (type === 'inlineStr') value = textOf(body);
      else {
        const v = new RegExp(`<${P}v>([\\s\\S]*?)<\\/${P}v>`).exec(body)?.[1];
        if (v === undefined) value = '';
        else if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'b') value = v.trim() === '1' ? 'TRUE' : 'FALSE';
        else if (type === 'e') { errorCells.push(at); value = ''; }
        else value = xmlUnescape(v);
      }
      if (value.length > WORKBOOK_LIMITS.maxCellChars) throw new ImportFileError(`${at} holds more than ${WORKBOOK_LIMITS.maxCellChars} characters.`);
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    rows.push({ n, cells });
  }
  return { name, rows, formulas, errorCells };
}
