import { EXAMPLE_HEADER, EXAMPLE_ROWS, SHEET_DEFS, SHEET_IDS, TEMPLATE_VERSION } from './course-template';
import { buildWorkbook } from './xlsx-workbook';

/** Test helper: the example course as plain tables (row 0 = header), editable, rebuilt into a real .xlsx. Rows are ACTIVE (the EXAMPLE marker is cleared) unless `marked`. */
export type Book = Record<string, string[][]>;

export function exampleBook(marked = false): Book {
  const book: Book = {};
  for (const id of SHEET_IDS) { const def = SHEET_DEFS[id]; book[def.name] = [[EXAMPLE_HEADER, ...def.columns.map((c) => c.header)], ...EXAMPLE_ROWS[id].map((cells) => [marked ? 'EXAMPLE' : '', ...cells])]; }
  return book;
}

export function column(book: Book, sheet: string, header: string): number {
  const i = book[sheet][0].indexOf(header); if (i < 0) throw new Error(`no column ${header} in ${sheet}`); return i;
}
export function setCell(book: Book, sheet: string, row: number, header: string, value: string): void { book[sheet][row - 1][column(book, sheet, header)] = value; }

export function workbookOf(book: Book, opts: { readme?: boolean } = {}): Buffer {
  const sheets = Object.entries(book).map(([name, rows]) => ({ name, columns: rows[0].map(() => ({ width: 20 })), rows: rows.map((cells, i) => ({ cells, style: i === 0 ? 'header' as const : 'normal' as const })), freezeHeader: true }));
  if (opts.readme !== false) sheets.unshift({ name: 'README', columns: [{ width: 20 }, { width: 60 }], rows: [{ cells: ['VISTA Course Template', ''], style: 'header' }, { cells: ['Template version', TEMPLATE_VERSION], style: 'normal' }], freezeHeader: false });
  return buildWorkbook(sheets);
}

import { readZip, zip } from './question-import';
/** Test helper: rewrites the XML parts of a built workbook (to plant formulas, macros or links that the writer would never produce). */
export function patchWorkbook(buf: Buffer, edit: (parts: Map<string, string>) => void, extra: Array<{ name: string; data: string }> = []): Buffer {
  const parts = readZip(buf, /.*/);
  const text = new Map([...parts].map(([n, b]) => [n, b.toString('utf8')]));
  edit(text);
  return zip([...[...text].map(([name, data]) => ({ name, data: Buffer.from(data) })), ...extra.map((e) => ({ name: e.name, data: Buffer.from(e.data) }))]);
}
