import { strToU8, zipSync } from 'fflate';
import { readWorkbook, writeWorkbook } from './menu-workbook';

describe('menu workbook', () => {
  it('reads back what it writes, with names in Hindi, amounts and signs that XML reserves', () => {
    const rows = [['Name', 'Price', 'Note'], ['मिठाई & <Co>', 12.5, ' two\nlines '], ['=1+1', null, 'x']];
    const sheets = readWorkbook(writeWorkbook([{ name: 'Menu', rows, choices: [{ column: 0, values: ['a', 'b'] }] }, { name: 'Outlet prices', rows: [['Outlet']] }]));
    expect(sheets.map((sheet) => sheet.name)).toEqual(['Menu', 'Outlet prices']);
    expect(sheets[0].rows.map((row) => row.map((cell) => cell.trim()))).toEqual([['Name', 'Price', 'Note'], ['मिठाई & <Co>', '12.5', 'two\nlines'], ['=1+1', '', 'x']]);
  });

  it('reads shared and formatted text, skipped cells and rows, and what a formula came to', () => {
    const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const files = {
      'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Menu" sheetId="1" r:id="rId7"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': `<sst xmlns="${main}"><si><t>Name</t></si><si><r><t>Dal </t></r><r><t>Fry</t></r></si></sst>`,
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Price</t></is></c></row>
        <row r="3"><c r="A3" t="s"><v>1</v></c><c r="C3"><f>10+9.99</f><v>19.989999999999998</v></c></row></sheetData></worksheet>`
    };
    const sheets = readWorkbook(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))));
    expect(sheets[0].rows.map((row) => row.join('|'))).toEqual(['Name||Price', '', 'Dal Fry||19.99']);
  });

  it('refuses a file that is not a workbook', () => {
    expect(() => readWorkbook(new Uint8Array([1, 2, 3]))).toThrow();
  });
});
