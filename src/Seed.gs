/**
 * ONE-TIME DATA LOAD (no sheet connection)
 * ----------------------------------------
 * setup() calls seedIfEmpty_() — on the very first setup it loads, from SeedData.gs + SeedHistory.gs:
 *   • Employees     — name, email, mobile, department, active (ONE list for Delegation + PC Checklist)
 *   • PC Checklist  — every recurring task (rule + exact old dates where the old system was irregular)
 *                   — the real history: every past row with its Planned & Actual (done / still pending)
 *   • Delegation    — the REAL delegation tasks of the old Delegation app ("Delegation Sheet v7", SeedDelegation.gs):
 *                     Pending / Completed / Week Shifted, old Task IDs, revisions linked again
 *   • Holidays
 * Seeding never runs again once employees exist (nothing is overwritten or duplicated).
 */

const SEED_DAY0 = '2026-01-01';   // base of the compact dates in SeedHistory.gs

function seedIfEmpty_() {
  if (getEmployees_().length) return null;
  return withLock_(function () { return seedAll_(); });
}

/** Pure planning (unit-tested). */
function seedPlan_(today) {
  const notes = [];
  const clean = function (s) { return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[ ]{2,}/g, ' ').replace(/\s+\n/g, '\n').replace(/\n+$/g, '').trim(); };

  const employees = [], byName = {};
  // [Checklist name, Department, Email, Mobile, Active, Delegation (full) name]
  SEED_EMPLOYEES.forEach(function (r) {
    const short = clean(r[0]), full = clean(r[5]) || short;
    if (!short || byName[short.toLowerCase()]) return;
    const e = {
      EmpID: 'ID-' + (employees.length + 1), Name: full, DelegationName: full, ChecklistName: short,
      Email: clean(r[2]).toLowerCase().replace(/\s+/g, ''), Phone: String(r[3] || '').replace(/[^\d+]/g, ''), Department: clean(r[1]), Location: '', Active: r[4] !== false,
    };
    employees.push(e); byName[short.toLowerCase()] = e;
  });
  // mobile numbers exactly as in the old Delegation app's Doer List
  oldDelegationNumbers_(employees).forEach(function (c) { c.e.Phone = c.to; notes.push('Mobile from old Delegation Doer List: ' + c.e.Name + ' ' + (c.from || '-') + ' → ' + c.to); });
  // people who only appear in the old delegation history (left the company) → inactive, so their old tasks keep an owner
  oldDelegationMissingPeople_(employees).forEach(function (e) { employees.push(e); });
  // same EmpID + Location as the original EM Scoring "Master doer" list (so scores line up 1:1)
  emAssignIds_(employees).forEach(function (n) { notes.push(n); });
  // The restored Delegation rows need an owner, but do not opt that owner back into new work or reminders.
  employees.forEach(function (e) { if (e.EmpID === 'ID-35') e.Active = false; });

  const schedules = SEED_TASKS.map(function (t, i) {
    const emp = byName[clean(t[0]).toLowerCase()];
    if (!emp) throw new Error('Seed task ' + (i + 1) + ': unknown person "' + t[0] + '"');
    const rule = {
      freq: t[4], weekdays: String(t[5] || '').split(',').filter(Boolean).map(Number),
      monthDay: t[6] === '' ? '' : (t[6] === 'L' ? 'L' : Number(t[6])), start: t[7], end: '',
      fixed: String(t[8] || '').split(',').filter(Boolean), fixedUntil: t[9] || '',
    };
    const ended = t[10] === 1 || clIsStopped_(t[12], t[0], t[2], t[3]);   // red in the old Task List = stopped (ChecklistStopped.gs)
    let check = '';
    if (/^E/i.test(t[3])) check = 'old frequency "' + t[3] + '" → ' + describeRule_(rule);
    return { idx: i, emp: emp, task: clean(t[2]), dept: clean(t[1]) || emp.Department, code: t[3], rule: rule, ended: ended, active: emp.Active && !ended, check: check,
      dueTime: /^\d{2}:\d{2}$/.test(String(t[11] || '')) ? String(t[11]) : '', prefix: String(t[12] || '') };
  });
  schedules.forEach(function (s) { if (s.check) notes.push('CHECK ' + s.emp.Name + ' · ' + s.task + ' → ' + s.check); });

  const holidays = SEED_HOLIDAYS.map(function (h) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(h[0]);
    return { date: m[3] + '-' + pad2_(+m[2]) + '-' + pad2_(+m[1]), name: clean(h[1]) };
  });
  return { employees: employees, schedules: schedules, holidays: holidays, notes: notes };
}

/** Expands SeedHistory.gs into checklist rows. */
function seedHistoryRows_(plan, today, now) {
  const day0 = dayNum_(SEED_DAY0);
  const base = parseYmd_(SEED_DAY0).getTime();
  const out = [];
  SEED_HISTORY.join(';').split(';').forEach(function (line) {
    if (!line) return;
    const p = line.split(',');
    const s = plan.schedules[parseInt(p[0], 36)];
    const id = s.prefix ? s.prefix + parseInt(p[1], 36) : parseInt(p[1], 36);   // Factory "F-12", Alco Office "AO-12", Alco Factory "AF-12"
    const due = fromDayNum_(day0 + parseInt(p[2], 36));
    const hm = p[3] ? p[3].slice(0, 2) + ':' + p[3].slice(2, 4) : APP.CHECKLIST_DUE_TIME;
    const actual = p[4] ? new Date(base + parseInt(p[4], 36) * 60000) : '';
    const delay = actual ? dayNum_(ymd_(actual)) - dayNum_(due) : '';
    out.push({
      'Task ID': id, Name: s.emp.ChecklistName, 'Email of Person Accountable': s.emp.Email, Department: s.dept, Task: s.task, Freq: s.code,
      Planned: parseYmd_(due, hm), Actual: actual, Status: actual ? 'Completed' : 'Pending',
      ScheduleID: s.id, EmpID: s.emp.EmpID, DueDay: due, OnTime: actual ? (delay <= 0 ? 'Yes' : 'No') : '', DelayDays: actual ? Math.max(0, delay) : '',
      CompletedBy: actual ? 'Old system' : '', ReminderSentAt: due <= today ? now : '', CreatedAt: now,
    });
  });
  return out;
}

function seedAll_() {
  const today = todayYmd_();
  const now = new Date();
  const p = seedPlan_(today);

  appendRows_(SHEET.EMP, p.employees.map(function (e) { return Object.assign({}, e, { CreatedAt: now, UpdatedAt: now }); }));

  const haveHol = holidaySet_();
  appendRows_(SHEET.HOL, p.holidays.filter(function (h) { return !haveHol[h.date]; }).map(function (h) { return { Date: parseYmd_(h.date), Name: h.name }; }));
  const hol = holidaySet_();

  const schRows = p.schedules.map(function (s) {
    s.id = (/^A[OF]-$/.test(s.prefix) ? 'ALCO-S' : 'S') + nextSeq_('SCH_SEQ', 1)[0];
    return {
      ScheduleID: s.id, EmpID: s.emp.EmpID, Name: s.emp.ChecklistName, Email: s.emp.Email, Department: s.dept, Task: s.task,
      Freq: s.rule.freq, Weekdays: s.rule.weekdays.join(','), MonthDay: s.rule.monthDay === '' ? '' : String(s.rule.monthDay),
      StartDate: parseYmd_(s.rule.start), EndDate: '', Active: s.ended ? 'Ended' : s.active, CreatedAt: now, UpdatedAt: now,
      Notes: 'Loaded once from the old checklist (code ' + s.code + ')' + (s.check ? ' — CHECK: ' + s.check : ''),
      FixedDates: s.rule.fixed.join(','), FixedUntil: s.rule.fixedUntil ? parseYmd_(s.rule.fixedUntil) : '', DueTime: s.dueTime,
    };
  });
  appendRows_(SHEET.SCH, schRows);

  // real history (old Task IDs kept)
  const hist = seedChecklistHistory_(p, today, now);
  stopRedChecklist_();   // items of red (stopped) tasks → Cancelled

  // Delegation: the real tasks of the old Delegation app (never copies of checklist tasks)
  const delRows = oldDelegationRows_(p.employees);
  for (let i = 0; i < delRows.length; i += 2000) appendRows_(SHEET.DEL, delRows.slice(i, i + 2000));
  PropertiesService.getScriptProperties().setProperty('DEL_IMPORT_DAY', today);

  // next 7 days of checklist (today already exists from the history) — no emails on setup day
  const created = syncChecklist_(null);
  created.forEach(function (c) { if (c.DueDay === today) { const row = findRow_(SHEET.CL, c['Task ID']); if (row) updateObj_(SHEET.CL, row, { ReminderSentAt: now }); } });

  // the seed history ends on SEED_AS_OF: days after it (until today) were done in the old system and are not here
  const asOf = typeof SEED_AS_OF === 'string' ? SEED_AS_OF : '';
  const gapDays = asOf ? dayNum_(today) - dayNum_(asOf) : 0;
  const delGap = typeof SEED_DEL_AS_OF === 'string' ? dayNum_(today) - dayNum_(SEED_DEL_AS_OF) : 0;
  if (delGap > 1) p.notes.unshift('WARNING: old delegation data is ' + delGap + ' days old (up to ' + SEED_DEL_AS_OF + '). Refresh it (python tools/refresh-delegation.py) and run reloadDelegationFromOldSystem.');
  if (gapDays > 1) p.notes.unshift('WARNING: seed data is ' + gapDays + ' days old (up to ' + asOf + '). Refresh it (README 2a: tools/extract-checklist.py + tools/refresh-checklist.js) before going live, so the latest work from the old system is included.');
  const summary = {
    asOf: asOf, gapDays: gapDays,
    employees: p.employees.length, checklistTasks: p.schedules.filter(function (s) { return !s.ended; }).length, endedTasks: p.schedules.filter(function (s) { return s.ended; }).length,
    historyRows: hist.length, historyDone: hist.filter(function (h) { return h.Actual; }).length, delegationTasks: delRows.length, delegationPending: delRows.filter(function (r) { return r.Status === 'Pending'; }).length, holidays: p.holidays.length, upcoming: created.length, notes: p.notes,
  };
  log_('App', 'SEED', '', JSON.stringify(summary).slice(0, 480));
  Logger.log(JSON.stringify(summary, null, 2));
  return summary;
}

/** Loads the old checklist rows + sets the numbering and the import-day holidays (shared by setup and the reload). */
function seedChecklistHistory_(p, today, now) {
  const props = PropertiesService.getScriptProperties();
  const hist = seedHistoryRows_(p, today, now);
  const maxId = hist.reduce(function (m, r) { return Math.max(m, Number(r['Task ID']) || 0); }, typeof SEED_CL_SEQ === 'number' ? SEED_CL_SEQ : 0);
  props.setProperty('CL_SEQ', String(Math.max(maxId, Number(props.getProperty('CL_SEQ') || 0))));
  props.setProperty('HOL_AT_IMPORT', Object.keys(holidaySet_()).sort().join(','));   // the old sheets already planned around these
  HOL_BASE_ = null;
  for (let i = 0; i < hist.length; i += 2000) appendRows_(SHEET.CL, hist.slice(i, i + 2000));
  return hist;
}

/**
 * CLEAN + RELOAD the PC Checklist (run from the Apps Script editor / node server/cli.js reload-checklist; asks nothing — read this first):
 *   1. removes EVERY row of the Checklist and ChecklistSchedules tabs and the queued (not yet sent) checklist emails
 *   2. adds the people of the Factory / Alco sheets who are not employees yet (same EmpID as the original EM master)
 *   3. adds the Office gazetted holidays that are missing
 *   4. loads every recurring task and every old row from SeedData.gs + SeedHistory.gs (refresh them first: tools/extract-checklist.py
 *      + tools/refresh-checklist.js) — old Task IDs, planned date + time and done time exactly as in the 4 old sheets
 *   5. builds the next 7 days (today's items count as already reminded, so nothing is emailed by the reload)
 * Delegation, employees' emails / mobiles and the settings are not touched.
 */
function reloadChecklistFromOldSystem() {
  return withLock_(function () {
    const today = todayYmd_(), now = new Date();
    const ss = SpreadsheetApp.getActive();
    [SHEET.SCH, SHEET.CL].forEach(function (n) { ensureSheet_(ss, n); });
    const removed = {};
    [SHEET.CL, SHEET.SCH].forEach(function (n) { const t = sh_(n), k = Math.max(0, t.getLastRow() - 1); removed[n] = k; if (k) t.deleteRows(2, k); });
    let dropped = 0;
    const q = sh_(SHEET.QUEUE);
    if (q.getLastRow() > 1) {
      const qa = readAll_(SHEET.QUEUE);
      for (let i = qa.length - 1; i >= 0; i--) if (qa[i].Status === 'Queued' && /^CL/.test(String(qa[i].Kind))) { q.deleteRow(qa[i]._row); dropped++; }
    }

    const p = seedPlan_(today);
    // map the plan's people to the employees of this database (by checklist name); add the missing ones
    const emps = getEmployees_();
    const byShort = {};
    emps.forEach(function (e) { byShort[String(e.ChecklistName || e.Name).trim().toLowerCase()] = e; });
    let next = emps.concat(EM_MASTER.map(function (m) { return { EmpID: m[0] }; })).reduce(function (mx, e) { return Math.max(mx, Number(String(e.EmpID).replace(/\D/g, '')) || 0); }, 0);
    const usedIds = {}; emps.forEach(function (e) { usedIds[String(e.EmpID)] = 1; });
    const add = [];
    p.employees.forEach(function (pe) {
      const k = String(pe.ChecklistName).trim().toLowerCase();
      if (byShort[k]) { pe.EmpID = byShort[k].EmpID; pe.Email = byShort[k].Email; pe.Active = byShort[k].Active; return; }
      if (!p.schedules.some(function (s) { return s.emp === pe; })) return;   // only people who own checklist tasks
      if (usedIds[pe.EmpID]) pe.EmpID = 'ID-' + (++next);
      usedIds[pe.EmpID] = 1;
      add.push(Object.assign({}, pe, { CreatedAt: now, UpdatedAt: now }));
      byShort[k] = pe;
    });
    if (add.length) appendRows_(SHEET.EMP, add);
    p.schedules.forEach(function (s) { s.active = isActive_(s.emp) && !s.ended; });

    const haveHol = holidaySet_();
    const newHol = p.holidays.filter(function (h) { return !haveHol[h.date]; });
    appendRows_(SHEET.HOL, newHol.map(function (h) { return { Date: parseYmd_(h.date), Name: h.name }; }));

    PropertiesService.getScriptProperties().setProperty('SCH_SEQ', '0');
    const schRows = p.schedules.map(function (s) {
      s.id = (/^A[OF]-$/.test(s.prefix) ? 'ALCO-S' : 'S') + nextSeq_('SCH_SEQ', 1)[0];
      return {
        ScheduleID: s.id, EmpID: s.emp.EmpID, Name: s.emp.ChecklistName, Email: s.emp.Email, Department: s.dept, Task: s.task,
        Freq: s.rule.freq, Weekdays: s.rule.weekdays.join(','), MonthDay: s.rule.monthDay === '' ? '' : String(s.rule.monthDay),
        StartDate: parseYmd_(s.rule.start), EndDate: '', Active: s.ended ? 'Ended' : s.active, CreatedAt: now, UpdatedAt: now,
        Notes: 'Loaded once from the old checklist (code ' + s.code + ')' + (s.check ? ' — CHECK: ' + s.check : ''),
        FixedDates: s.rule.fixed.join(','), FixedUntil: s.rule.fixedUntil ? parseYmd_(s.rule.fixedUntil) : '', DueTime: s.dueTime,
      };
    });
    appendRows_(SHEET.SCH, schRows);
    PropertiesService.getScriptProperties().setProperty('CL_SEQ', '0');
    const hist = seedChecklistHistory_(p, today, now);
    stopRedChecklist_();   // items of red (stopped) tasks → Cancelled
    const created = syncChecklist_(null);
    created.forEach(function (c) { if (c.DueDay === today) { const row = findRow_(SHEET.CL, c['Task ID']); if (row) updateObj_(SHEET.CL, row, { ReminderSentAt: now }); } });
    PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '1');

    const summary = { removedChecklistRows: removed[SHEET.CL], removedRecurringTasks: removed[SHEET.SCH], removedQueuedEmails: dropped,
      peopleAdded: add.map(function (e) { return e.ChecklistName + ' (' + e.EmpID + ')'; }), holidaysAdded: newHol.length,
      recurringTasks: schRows.length, running: schRows.filter(function (r) { return r.Active === true; }).length,
      rowsLoaded: hist.length, done: hist.filter(function (h) { return h.Actual; }).length, pending: hist.filter(function (h) { return !h.Actual; }).length,
      upcomingCreated: created.length, oldSheetsAsOf: SEED_AS_OF, notes: p.notes.filter(function (n) { return /WARNING|CHECK/.test(n); }).slice(0, 20) };
    log_('App', 'CL_RELOAD', '', JSON.stringify(summary).slice(0, 480));
    Logger.log(JSON.stringify(summary, null, 2));
    return summary;
  });
}

/** Fresh start: empties this database (data tabs; settings kept) and loads the seed again. Run from the editor. */
function resetAndReseed_DANGER() {
  withLock_(function () {
    [SHEET.EMP, SHEET.DEL, SHEET.SCH, SHEET.CL, SHEET.HOL, SHEET.QUEUE, SHEET.LOG].forEach(function (n) {
      const s = sh_(n);
      if (s.getLastRow() > 1) s.deleteRows(2, s.getLastRow() - 1);
    });
    PropertiesService.getScriptProperties().setProperty('CL_SEQ', '0');
    PropertiesService.getScriptProperties().setProperty('SCH_SEQ', '0');
  });
  return seedIfEmpty_();
}

/* ======================= OLD DELEGATION DATA (SeedDelegation.gs) ======================= */

const OLD_DEL_STATUS = { P: 'Pending', C: 'Completed', W: 'Week Shifted' };
const OLD_DEL_BY = 'Old system';

/** Finds the employee of an old delegation name (Delegation name, then full name, then checklist name). */
function oldDelegationFind_(employees, name) {
  const k = String(name || '').trim().toLowerCase();
  const by = function (f) { return employees.filter(function (e) { return String(e[f] || '').trim().toLowerCase() === k; })[0]; };
  return by('DelegationName') || by('Name') || by('ChecklistName') || null;
}

/** Employees whose mobile differs from the old Delegation Doer List → [{e, from, to}] (the old number is used exactly). */
function oldDelegationNumbers_(employees) {
  const out = [];
  SEED_DEL_DOERS.forEach(function (d) {
    const e = oldDelegationFind_(employees, d[0]);
    if (e && d[1] && String(e.Phone || '') !== d[1]) out.push({ e: e, from: String(e.Phone || ''), to: d[1] });
  });
  return out;
}

/** Old delegation people who are not employees here → new INACTIVE employees (EmpID is given by the caller). */
function oldDelegationMissingPeople_(employees) {
  const out = [];
  SEED_DEL_PEOPLE.forEach(function (p) {
    if (oldDelegationFind_(employees.concat(out), p[0])) return;
    out.push({ EmpID: '', Name: p[0], DelegationName: p[0], ChecklistName: p[0], Email: '', Phone: String(p[1] || ''), Department: '', Location: '', Active: false });
  });
  return out;
}

/** SeedDelegation.gs → Delegation sheet rows (old Task IDs, status, revisions linked, owner = employee here). */
function oldDelegationRows_(employees) {
  const people = SEED_DEL_PEOPLE.map(function (p) {
    const e = oldDelegationFind_(employees, p[0]);
    if (!e) throw new Error('Old delegation: no employee for "' + p[0] + '"');
    return e;
  });
  const rows = [];
  SEED_DEL.forEach(function (x, i) {
    const e = people[x[1]], st = OLD_DEL_STATUS[x[5]], parent = x[6] >= 0 ? rows[x[6]] : null;
    const rowPhone = String(x[7] || '').split(' - ').slice(1).join(' - ').trim();   // number written in the old Name cell
    rows.push({
      TaskID: x[0], EmpID: e.EmpID, Name: e.Name, DelegationName: e.DelegationName || e.Name, Phone: rowPhone || e.Phone, Email: e.Email,
      Task: x[2], PlannedDate: parseYmd_(x[4]), Status: st,
      RevisionNo: parent ? Number(parent.RevisionNo) + 1 : 0, RootTaskID: parent ? parent.RootTaskID : x[0], ParentTaskID: parent ? parent.TaskID : '',
      RevisionReason: st === 'Week Shifted' ? 'Revised in the old system' : '',
      CreatedAt: parseYmd_(x[3]), CreatedBy: OLD_DEL_BY,
      CompletedBy: st === 'Completed' ? OLD_DEL_BY : '',
      Remarks: st === 'Completed' ? 'Done in the old system (it did not record the completion date)' : '',
      OldName: x[7], FirstDate: parseYmd_(x[3]), Revision1: x[8] ? parseYmd_(x[8]) : '', Revision2: x[9] ? parseYmd_(x[9]) : '', TotalRevisions: x[10],
    });
  });
  return rows;
}

/**
 * CLEAN + RELOAD Delegation (run from the Apps Script editor; asks nothing, so read this first):
 *   1. removes EVERY row of the Delegation tab (old checklist copies, test tasks — all of it)
 *   2. removes queued (not yet sent) Delegation emails
 *   3. sets every mobile number exactly as in the old Delegation Doer List; adds people of the old history who are not employees here as INACTIVE employees
 *   4. loads the real tasks of the old Delegation app from SeedDelegation.gs (refresh it first: tools/refresh-delegation.py)
 * EM Score: old-system tasks count only when their planned date is on/after today (the import day) — the old
 * system did not record completion dates, so older tasks can never be scored fairly.
 */
function reloadDelegationFromOldSystem() {
  return withLock_(function () {
    const today = todayYmd_(), now = new Date();
    ensureSheet_(SpreadsheetApp.getActive(), SHEET.DEL);   // adds the old-app columns to an existing database
    const d = sh_(SHEET.DEL), before = Math.max(0, d.getLastRow() - 1);
    if (before) d.deleteRows(2, before);

    const q = sh_(SHEET.QUEUE);
    let dropped = 0;
    if (q.getLastRow() > 1) {
      const qa = readAll_(SHEET.QUEUE);
      for (let i = qa.length - 1; i >= 0; i--) {
        if (qa[i].Status === 'Queued' && /^DEL/.test(String(qa[i].Kind))) { q.deleteRow(qa[i]._row); dropped++; }
      }
    }

    const emps = getEmployees_();
    const numbers = oldDelegationNumbers_(emps).map(function (c) {
      updateObj_(SHEET.EMP, c.e._row, { Phone: c.to, UpdatedAt: now }); c.e.Phone = c.to;
      return c.e.Name + ': ' + (c.from || '-') + ' → ' + c.to;
    });
    const add = oldDelegationMissingPeople_(emps);
    let next = emps.concat(EM_MASTER.map(function (m) { return { EmpID: m[0] }; })).reduce(function (mx, e) { return Math.max(mx, Number(String(e.EmpID).replace(/\D/g, '')) || 0); }, 0);
    add.forEach(function (e) { e.EmpID = 'ID-' + (++next); e.CreatedAt = now; e.UpdatedAt = now; });
    if (add.length) appendRows_(SHEET.EMP, add);

    const rows = oldDelegationRows_(emps.concat(add));
    for (let i = 0; i < rows.length; i += 2000) appendRows_(SHEET.DEL, rows.slice(i, i + 2000));
    PropertiesService.getScriptProperties().setProperty('DEL_IMPORT_DAY', today);
    PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '1');

    const n = function (st) { return rows.filter(function (r) { return r.Status === st; }).length; };
    const summary = { removedRows: before, removedQueuedEmails: dropped, mobilesFromOldDoerList: numbers, inactivePeopleAdded: add.map(function (e) { return e.Name + ' (' + e.EmpID + ')'; }),
      loaded: rows.length, pending: n('Pending'), completed: n('Completed'), weekShifted: n('Week Shifted'), oldSheetAsOf: SEED_DEL_AS_OF, scoredFrom: today };
    log_('App', 'DEL_RELOAD', '', JSON.stringify(summary).slice(0, 480));
    Logger.log(JSON.stringify(summary, null, 2));
    return summary;
  });
}
