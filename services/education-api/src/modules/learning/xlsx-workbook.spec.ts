import { buildWorkbook, readWorkbook, WORKBOOK_LIMITS } from './xlsx-workbook';
import { patchWorkbook } from './course-xlsx.test-support';

const one = (rows: string[][], name = 'Data') => buildWorkbook([{ name, columns: rows[0].map(() => ({ width: 10 })), rows: rows.map((cells) => ({ cells })) }]);

describe('xlsx-workbook', () => {
  it('round-trips Unicode, multi-line text, leading zeros and XML-special characters, with true row and column positions', () => {
    const wb = readWorkbook(one([['Key', 'Text'], ['007', 'Nhập môn\n"dòng 2" <b>&amp;</b>'], ['', 'only B'], ['x', '😀']]));
    const s = wb.byName.get('Data')!;
    expect(s.rows.map((r) => r.n)).toEqual([1, 2, 3, 4]);
    expect(s.rows[1].cells).toEqual(['007', 'Nhập môn\n"dòng 2" <b>&amp;</b>']);
    expect(s.rows[2].cells).toEqual(['', 'only B']); expect(s.rows[3].cells[1]).toBe('😀');
  });
  it('finds sheets by name in any order and decodes escaped sheet names', () => {
    const wb = readWorkbook(buildWorkbook([{ name: 'A & B', columns: [{ width: 5 }], rows: [{ cells: ['1'] }] }, { name: 'Second', columns: [{ width: 5 }], rows: [{ cells: ['2'] }] }]));
    expect(wb.sheets.map((s) => s.name)).toEqual(['A & B', 'Second']); expect(wb.byName.get('Second')!.rows[0].cells[0]).toBe('2');
  });
  it('rejects control characters at write time without corrupting the XML', () => {
    const wb = readWorkbook(one([['h'], ['a\u0000b\u0007c']])); expect(wb.byName.get('Data')!.rows[1].cells[0]).toBe('abc');
  });
  it('reads booleans, numbers, shared strings and rich text, and reports formulas and error cells with their position without evaluating them', () => {
    const buf = patchWorkbook(one([['a', 'b', 'c', 'd', 'e']]), (p) => {
      const k = [...p.keys()].find((n) => n.startsWith('xl/worksheets/'))!;
      p.set(k, p.get(k)!.replace('</sheetData>', '<row r="3"><c r="A3" t="b"><v>1</v></c><c r="B3"><v>60</v></c><c r="C3" t="s"><v>0</v></c><c r="D3"><f>1+1</f><v>2</v></c><c r="E3" t="e"><v>#N/A</v></c></row></sheetData>'));
      p.set('xl/sharedStrings.xml', '<sst><si><r><t>Ri</t></r><r><t>ch</t></r><rPh><t>ignored</t></rPh></si></sst>');
    });
    const s = readWorkbook(buf).byName.get('Data')!;
    expect(s.rows[1]).toEqual({ n: 3, cells: ['TRUE', '60', 'Rich', '', ''] }); expect(s.formulas).toEqual(['Data!D3']); expect(s.errorCells).toEqual(['Data!E3']);
  });
  it('limits rows, columns, cell size, sheets and file size', () => {
    const rows = Array.from({ length: WORKBOOK_LIMITS.maxRowsPerSheet + 2 }, (_, i) => [String(i)]);
    expect(() => readWorkbook(one(rows))).toThrow(/more than 3000 rows/);
    expect(() => readWorkbook(one([Array.from({ length: 41 }, (_, i) => `c${i}`)]))).toThrow(/beyond column/);
    expect(() => readWorkbook(one([['x'.repeat(WORKBOOK_LIMITS.maxCellChars + 1)]]))).toThrow(/more than 32767 characters/);
    expect(() => readWorkbook(Buffer.alloc(WORKBOOK_LIMITS.maxBytes + 1, 0x50))).toThrow(/larger than 1 MB/);
    expect(() => readWorkbook(Buffer.from('not a zip at all'))).toThrow(/not an \.xlsx/);
  });
  it('a highly compressible part cannot blow past the inflate budget', () => {
    const buf = patchWorkbook(one([['a']]), (p) => { const k = [...p.keys()].find((n) => n.startsWith('xl/worksheets/'))!; p.set(k, p.get(k)!.replace('<sheetData>', `<sheetData><!--${' '.repeat(9 * 1024 * 1024)}-->`)); });
    expect(() => readWorkbook(buf)).toThrow(/too large|could not be read/);
  });
  it('refuses external workbook references', () => {
    const buf = patchWorkbook(one([['a']]), (p) => { p.set('xl/workbook.xml', p.get('xl/workbook.xml')!.replace('</sheets>', '</sheets><externalReferences><externalReference r:id="rId9"/></externalReferences>')); });
    expect(() => readWorkbook(buf)).toThrow(/links to other workbooks/);
  });
});
