import sys, openpyxl
src, dst = sys.argv[1:3]
wb = openpyxl.load_workbook(src)
n = 0
for ws in wb.worksheets:
    if ws.title == 'README': continue
    for r in range(2, ws.max_row + 1):
        if str(ws.cell(r, 1).value or '').strip().upper() == 'EXAMPLE':
            ws.cell(r, 1).value = None; n += 1
wb.save(dst); print(n)
