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

if len(sys.argv) not in (6, 7):
    print(__doc__); sys.exit(1)
SRC = [('office', 'Office', ''), ('factory', 'Factory', 'F-'), ('alco-office', 'Alco - Office', 'AO-'), ('alco-factory', 'Alco - Factory', 'AF-')]

def v(x):
    if isinstance(x, dt.datetime): return x.strftime('%Y-%m-%d %H:%M:%S')
    if isinstance(x, dt.date): return x.strftime('%Y-%m-%d')
    if isinstance(x, float) and x.is_integer(): return str(int(x))
    if isinstance(x, (int, float)): return repr(x)
    return '' if x is None else str(x).strip()

from pathlib import Path
roster = json.loads((Path(__file__).resolve().parents[1] / 'src/ChecklistRoster.gs').read_text().split(' = ', 1)[1].strip().rstrip(';'))
as_of = dt.date.fromisoformat(sys.argv[6]) if len(sys.argv) == 7 else dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()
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
    # Task List carries the deletion colours. Master carries the dated occurrences.
    def task_key(name, task, freq):
        return tuple(' '.join(v(col).lower().split()) for col in (name, task, freq))
    departments = roster['companies']['Alco' if key.startswith('alco') else 'ZV']
    canonical = {n.lower(): n for n in departments}
    canonical.update({n.lower(): dest for n, dest in roster['aliases'].items() if dest in departments})
    active = set()
    source_only = []
    highest_id = 0
    source_names = {}
    deleted = set()
    for row in wb['Task List'].iter_rows(min_row=2):
        if not row[0].value or not row[1].value: continue
        k = task_key(row[1].value, row[0].value, row[3].value)

        if k[0] in {"snehal", "vijay patil"}: continue
        source_names[k] = v(row[1].value)
        red = row[0].fill.fgColor.value == 'FFFF0000'
        (deleted if red else active).add(k)
        if not red:
            source_only.append((k, row[0].row, [v(cell.value) for cell in row[:6]]))
    if active & deleted:
        sys.exit('%s: ambiguous red and active task keys: %s' % (path, active & deleted))
    matched = set()
    for n, r in enumerate(wb['Master'].iter_rows(min_row=2, values_only=True), start=2):
        if not r or r[3] in (None, ''): continue
        highest_id = max(highest_id, int(r[3]))
        k = task_key(r[0], r[5], r[4])
        if k not in active:
            # The Office Task List transfers this monthly task from Abdul to Shaikh.
            # Retain only future, unfinished occurrences under the new owner.
            if not (key == 'office' and k == ('abdul', 'tds payment & return', 'm')
                    and not r[7] and v(r[6])[:10] >= as_of.isoformat()): continue
            k = ('shaikh', k[1], k[2])
            if k not in active: continue
        r = list(r)
        r[0] = source_names[k]
        r[2] = departments.get(canonical.get(k[0]), r[2])
        matched.add(k)
        d['master'].append([n] + [v(x) for x in r[:8]])
    print('%s: %d active task keys, %d red keys, %d matched, %d dated rows' %
          (loc, len(active), len(deleted), len(matched), len(d['master'])))
    if active - matched:
        print('Task List only (no matching Master dates):', sorted(active - matched))
    for r in wb['Doer List'].iter_rows(min_row=2, values_only=True):
        if r and r[0]: d['doers'].append([v(x) for x in r[:5]])
    for r in wb['Holiday List'].iter_rows(min_row=2, values_only=True):
        if r: d['holidays'].append([v(x) for x in r[:10]])
    for k, n, (task, person, dept, freq, planned, status) in source_only:
        if k in matched: continue
        if not planned: sys.exit(f'{loc} Task List row {n}: missing planned date')
        d['master'].append([n, person, '', departments.get(canonical.get(k[0]), dept), str(highest_id+n), freq, task, planned, ''])
    out[key] = d
    print('%-13s Master rows %6d · doers %3d' % (key, len(d['master']), len(d['doers'])))
json.dump(out, open(sys.argv[5], 'w', encoding='utf-8'), ensure_ascii=False)
print('Wrote', sys.argv[5])
