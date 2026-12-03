"""
Delegation data from the OLD system -> src/SeedDelegation.gs (permanent copy inside the app).

Source: "Delegation Sheet v7" (Google Sheet 11d96L5Dee6lPWs9TokF9j727PJh-tZxlW64ACE1xti8), tabs "Master" and
        "Doer List" (the old Delegation web app reads and writes these). The old sheet is only READ, never changed.

Usage (right before go-live, so the newest tasks are included):
  1. Google Drive -> Delegation Sheet v7 -> File -> Download -> Microsoft Excel (.xlsx)
  2. python tools/refresh-delegation.py "<downloaded .xlsx>" [as-of yyyy-mm-dd]
  3. deploy; then in the Apps Script editor run  reloadDelegationFromOldSystem   (or a fresh setup loads it)

Kept EXACTLY as in the old sheet: every Master row (Task ID, Name cell with its number, Task, First Date, Revision 1,
Revision 2, Latest Revision, Total Revisions, Status) and the whole Doer List (Name, Number, Email).
Revisions of the old system are separate rows (old row "Week Shifted" + new row) -> they are linked again by
person + same task text, in sheet order. A report is printed; nothing is guessed silently.
"""
import sys, re, json, datetime as dt, collections, os
import openpyxl

ALIAS = {   # old "Name" (without number) -> the person's Delegation name in the new system (same human)
    'abdul r': 'Abdul Rehman',                 # accounts Abdul, 9221448407 — old sheet used both spellings
    'abdul rehman': 'Abdul Rehman',
    'zaid nedariya': 'Zaid Nedariya (ZRL)',    # same phone 9819806547 (RKL + ZRL tasks)
    'zaid nedariya (zrl)': 'Zaid Nedariya (ZRL)',
    'zaid nedariya (rkl)': 'Zaid Nedariya (ZRL)',
    'zrl': 'ZRL Sir',
    'ritul': 'Ritul Negandhi',
}
STATUS = {'Pending': 'P', 'Completed': 'C', 'Week Shifted': 'W'}

src = sys.argv[1]
as_of = sys.argv[2] if len(sys.argv) > 2 else dt.date.today().isoformat()
here = os.path.dirname(os.path.abspath(__file__))
out_path = os.path.join(here, '..', 'src', 'SeedDelegation.gs')

wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
ws = wb['Master']
head = [str(x or '').strip() for x in next(ws.iter_rows(min_row=1, max_row=1, values_only=True))]
need = ['Task ID', 'Name', 'Task', 'First Date', 'Revision 1', 'Revision 2', 'Latest Revision', 'Total Revisions', 'Status']
col = {h: head.index(h) for h in need}

def txt(v):   # a cell exactly as the old sheet shows it (whole numbers without ".0")
    if v is None: return ''
    if isinstance(v, float) and v.is_integer(): return str(int(v))
    return str(v).strip()

doers, doer_phone = [], {}   # old Delegation "Doer List" exactly: [Name, Number, Email]
for r in wb['Doer List'].iter_rows(min_row=2, values_only=True):
    if r and r[0]:
        doers.append([txt(r[0]), txt(r[1]), txt(r[2])])
        doer_phone[txt(r[0]).lower()] = txt(r[1])

def day(v):
    if isinstance(v, dt.datetime): return v.date().isoformat()
    if isinstance(v, dt.date): return v.isoformat()
    s = str(v or '').strip()
    m = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})', s)
    return '%s-%02d-%02d' % (m.group(3), int(m.group(2)), int(m.group(1))) if m else ''

def clean(s):
    s = str(s if s is not None else '').replace('\r\n', '\n').replace('\r', '\n').replace('\t', ' ')
    s = re.sub(r'[ ]{2,}', ' ', s)
    s = re.sub(r'\s+\n', '\n', s)
    return s.strip()

people, pidx, rows, skipped, ids = [], {}, [], [], collections.Counter()
for n, r in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
    if not r or not r[col['Task ID']]: continue
    tid = str(r[col['Task ID']]).strip()
    st = STATUS.get(str(r[col['Status']] or '').strip())
    raw = str(r[col['Name']] or '').strip()
    name, _, phone = raw.partition(' - ')
    name = name.strip()
    task = clean(r[col['Task']])
    first = day(r[col['First Date']])
    planned = day(r[col['Latest Revision']]) or first
    if not st or not task or not first or not name:
        skipped.append('row %d (%s %s): status=%r - not a real task row' % (n, tid, name, r[col['Status']])); continue
    if ids[tid]:
        skipped.append('row %d: Task ID %s already used by an earlier row - duplicate skipped' % (n, tid)); continue
    ids[tid] += 1
    person = ALIAS.get(name.lower(), name)
    if person not in pidx:
        pidx[person] = len(people); people.append([person, doer_phone.get(person.lower()) or phone.strip()])
    tot = r[col['Total Revisions']]
    rows.append([tid, pidx[person], task, first, planned, st, -1, raw,
                 day(r[col['Revision 1']]), day(r[col['Revision 2']]), '' if tot is None else txt(tot)])

# revision chains: same person + same task text, in sheet order; a row follows a "Week Shifted" row
last, links = {}, 0
for i, x in enumerate(rows):
    k = (x[1], x[2].lower())
    p = last.get(k)
    if p is not None and rows[p][5] == 'W' and x[4] >= rows[p][4]:
        x[6] = p; links += 1
    last[k] = i

js = lambda v: json.dumps(v, ensure_ascii=False)
with open(out_path, 'w', encoding='utf-8', newline='\n') as f:
    f.write('/**\n'
            ' * OLD DELEGATION SYSTEM - permanent copy of "Delegation Sheet v7" (tabs Master + Doer List, read-only source).\n'
            ' * Generated by tools/refresh-delegation.py - do not edit by hand.\n'
            ' * SEED_DEL_DOERS:  the old Doer List exactly [Name, Number, Email]\n'
            ' * SEED_DEL_PEOPLE: [delegation name, number]\n'
            ' * SEED_DEL: [old Task ID, person index, task, First Date, Latest Revision (= planned), P|C|W, revised-from row or -1,\n'
            ' *            old Name cell exactly (with number), Revision 1, Revision 2, Total Revisions]\n'
            ' */\n')
    f.write('const SEED_DEL_AS_OF = %s;   // the old sheet as it was on this day\n' % js(as_of))
    f.write('const SEED_DEL_DOERS = [\n' + ',\n'.join('  ' + js(d) for d in doers) + '\n];\n')
    f.write('const SEED_DEL_PEOPLE = [\n' + ',\n'.join('  ' + js(p) for p in people) + '\n];\n')
    f.write('const SEED_DEL = [\n' + ',\n'.join('  ' + js(x) for x in rows) + '\n];\n')

c = collections.Counter(x[5] for x in rows)
print('Rows imported: %d  (Pending %d / Completed %d / Week Shifted %d) / revision links %d' % (len(rows), c['P'], c['C'], c['W'], links))
print('Doer List: %d people' % len(doers))
print('People with tasks: %d' % len(people))
for i, p in enumerate(people):
    pc = collections.Counter(x[5] for x in rows if x[1] == i)
    print('   %-26s %-24s P %3d  C %4d  W %4d' % (p[0], p[1], pc['P'], pc['C'], pc['W']))
print('Skipped:', len(skipped)); [print('   ' + s) for s in skipped]
print('Wrote', os.path.normpath(out_path), '%.0f KB' % (os.path.getsize(out_path) / 1024))
