"""
PC Checklist data from the 4 OLD checklist sheets -> one JSON file (every row exactly as in the sheet).
The old sheets are only READ, never changed.

  Office   : "Office -ZV Steels - Checklist v7"  15uWtiWSkXUwsN8t89HPVka_WIWBIhzFTY58tqmCHWO8
  Factory  : "Factory Checklist Z.V STEEL"       1HwvDr4XqB5qQIbSRAKylo0Na5rdZFlTHSw8Il12T0gk
  Alco Off.: "Alco office Checklist"            1rjg_zhpdhpAX2pF515xgZynA-_kLvrcGrKH1N1Kn4zM
  Alco Fac.: " Factory Checklist ALCO"           1F5IVKP4kDQzJ7-58N5T7mj3SQDECWRJnQ6E4EUV699A

Usage (right before go-live):
  1. Google Drive -> each sheet -> File -> Download -> Microsoft Excel (.xlsx)
  2. python tools/extract-checklist.py office.xlsx factory.xlsx alco-office.xlsx alco-factory.xlsx  checklist.json
  3. node tools/refresh-checklist.js checklist.json [as-of yyyy-mm-dd]
Tabs read: Master (every planned row: Task ID, Name, Email, Department, Freq, Task, Planned, Actual), Doer List, Holiday List.
"""
import sys, json, datetime as dt
import openpyxl

if len(sys.argv) != 6:
    print(__doc__); sys.exit(1)
SRC = [('office', 'Office', ''), ('factory', 'Factory', 'F-'), ('alco-office', 'Alco - Office', 'AO-'), ('alco-factory', 'Alco - Factory', 'AF-')]

def v(x):
    if isinstance(x, dt.datetime): return x.strftime('%Y-%m-%d %H:%M:%S')
    if isinstance(x, dt.date): return x.strftime('%Y-%m-%d')
    if isinstance(x, float) and x.is_integer(): return str(int(x))
    if isinstance(x, (int, float)): return repr(x)
    return '' if x is None else str(x).strip()

out = {}
for (key, loc, prefix), path in zip(SRC, sys.argv[1:5]):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    need = ['Master', 'Doer List', 'Holiday List']
    miss = [t for t in need if t not in wb.sheetnames]
    if miss: sys.exit('%s: tab(s) %s not found - is this the right file?' % (path, miss))
    d = {'loc': loc, 'prefix': prefix, 'file': path, 'master': [], 'doers': [], 'holidays': []}
    head = [str(x or '').strip() for x in next(wb['Master'].iter_rows(min_row=1, max_row=1, values_only=True))]
    if head[3] != 'Task ID' or head[5] != 'Task' or head[6] != 'Planned' or head[7] != 'Actual':
        sys.exit('%s: Master columns are not as expected: %s' % (path, head[:9]))
    for n, r in enumerate(wb['Master'].iter_rows(min_row=2, values_only=True), start=2):
        if not r or r[3] in (None, ''): continue
        # [sheet row, Name, Email, Department, Task ID, Freq, Task, Planned, Actual]
        d['master'].append([n] + [v(x) for x in r[:8]])
    for r in wb['Doer List'].iter_rows(min_row=2, values_only=True):
        if r and r[0]: d['doers'].append([v(x) for x in r[:5]])
    for r in wb['Holiday List'].iter_rows(min_row=2, values_only=True):
        if r: d['holidays'].append([v(x) for x in r[:10]])
    out[key] = d
    print('%-13s Master rows %6d · doers %3d' % (key, len(d['master']), len(d['doers'])))
json.dump(out, open(sys.argv[5], 'w', encoding='utf-8'), ensure_ascii=False)
print('Wrote', sys.argv[5])
