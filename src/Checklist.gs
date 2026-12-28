/**
 * PC CHECKLIST — recurring tasks.
 *
 * A *schedule* (ChecklistSchedules sheet) describes the rule, e.g.
 *   "Mehtab · Data entry · Weekly on Monday".
 * Every night the engine creates the concrete *occurrences* (Checklist sheet) for
 * today … today+7, one row per due date, with Planned = due date 23:30 (same as the old sheet).
 * Done → Actual = click time, Status = Completed, OnTime / DelayDays calculated.
 *
 * Frequencies: D daily · W weekly · F fortnightly · M monthly · Q quarterly · Y yearly
 * Working days: Office Mon–Sat, Factory (ZV / ALCO) every day but Friday, minus the Holidays sheet.
 *   D on a holiday/Sunday → skipped.  W/F/M/Q/Y on a holiday/Sunday → moved to the PREVIOUS working day (same rule as the old checklist system).
 */

const FREQ_LABEL = { D: 'Daily', W: 'Weekly', F: 'Fortnightly', M: 'Monthly', N: 'Monthly (weekday)', Q: 'Quarterly', H: 'Half-yearly', Y: 'Yearly' };   // N: older tasks only (no longer offered)
const NTH_LABEL = ['', '1st', '2nd', '3rd', '4th', 'last'];
const WD_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** HH:mm of a schedule's occurrences (old sheets keep their own time, e.g. Factory 22:59; new tasks 23:30). */
function dueTimeOf_(s) { const t = String((s && s.DueTime) || ''); return /^\d{2}:\d{2}$/.test(t) ? t : APP.CHECKLIST_DUE_TIME; }

/** Holidays that existed when the old checklist data was loaded (the old sheets had already planned around them). */
let HOL_BASE_ = null;
function holBase_() {
  if (HOL_BASE_) return HOL_BASE_;
  const b = {};
  try { String(PropertiesService.getScriptProperties().getProperty('HOL_AT_IMPORT') || '').split(',').forEach(function (d) { if (d) b[d] = 1; }); } catch (e) { /* none */ }
  HOL_BASE_ = b;
  return b;
}

function maxChecklistId_() {
  try {
    const s = SpreadsheetApp.getActive().getSheetByName(SHEET.CL);
    if (!s || s.getLastRow() < 2) return 0;
    return s.getRange(2, 1, s.getLastRow() - 1, 1).getValues().reduce(function (m, r) { return Math.max(m, Number(r[0]) || 0); }, 0);
  } catch (e) { return 0; }
}

function nextSeq_(key, n) {
  const props = PropertiesService.getScriptProperties();
  const cur = Number(props.getProperty(key) || 0);
  props.setProperty(key, String(cur + n));
  const out = [];
  for (let i = 1; i <= n; i++) out.push(cur + i);
  return out;
}

function parseWeekdays_(v) {
  return String(v || '').split(/[,\s]+/).map(Number).filter(function (n) { return n >= 1 && n <= 7; });
}

function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

/** Normalised rule from a schedule row or a form. emp (optional, else looked up) gives the weekly off: Office Sunday, Factory Friday. */
function ruleOf_(s, emp) {
  const start = ymd_(s.StartDate) || String(s.StartDate || '');
  const md = String(s.MonthDay || '').toUpperCase();
  return {
    freq: String(s.Freq || '').toUpperCase(),
    weekdays: parseWeekdays_(s.Weekdays),
    monthDay: md === 'L' ? 'L' : (Number(md) || Number(start.slice(8, 10)) || 1),
    start: start,
    end: ymd_(s.EndDate) || (/^\d{4}-\d{2}-\d{2}$/.test(String(s.EndDate || '')) ? String(s.EndDate) : ''),
    fixed: String(s.FixedDates || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return /^\d{4}-\d{2}-\d{2}$/.test(x); }),
    fixedUntil: ymd_(s.FixedUntil) || (/^\d{4}-\d{2}-\d{2}$/.test(String(s.FixedUntil || '')) ? String(s.FixedUntil) : ''),
    fixedExact: /^\d{2}:\d{2}$/.test(String(s.DueTime || '')),   // loaded from the 4 old sheets: their dates are already final
    holBase: s.DueTime ? holBase_() : null,
    off: weekOffOf_(emp !== undefined ? emp : getEmployee_(s.EmpID)),
  };
}

function validateRule_(r) {
  if (!FREQ_LABEL[r.freq]) throw new Error('Choose a frequency.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start)) throw new Error('Start date is required.');
  if ((r.freq === 'W' || r.freq === 'F') && !r.weekdays.length) throw new Error('Pick at least one weekday.');
  if (r.freq === 'N' && r.weekdays.length !== 1) throw new Error('Pick exactly one weekday.');
  if (r.freq === 'N' && !(r.monthDay >= 1 && r.monthDay <= 5)) throw new Error('Pick which week of the month (1st–4th or last).');
  if (r.end && r.end < r.start) throw new Error('End date must be after start date.');
  if (r.monthDay !== 'L' && !(r.monthDay >= 1 && r.monthDay <= 31)) throw new Error('Date of month must be 1–31 or "Last".');
}

function describeRule_(r) {
  const days = r.weekdays.map(function (d) { return WD_SHORT[d]; }).join(', ');
  const md = r.monthDay === 'L' ? 'last day' : ordinal_(r.monthDay);
  switch (r.freq) {
    case 'D': return 'Every working day';
    case 'W': return 'Every week on ' + days;
    case 'F': return 'Every 2 weeks on ' + days;
    case 'M': return 'Monthly on the ' + md;
    case 'N': return 'Monthly on the ' + (NTH_LABEL[r.monthDay] || r.monthDay) + ' ' + (['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][r.weekdays[0]] || '');
    case 'Q': return 'Every 3 months on the ' + md;
    case 'H': return 'Every 6 months on the ' + md;
    case 'Y': return 'Every year on ' + (r.monthDay === 'L' ? 'the last day of ' : md + ' ') + Utilities.formatDate(parseYmd_(r.start, '12:00'), APP.TZ, 'MMMM');
  }
  return r.freq;
}

function ordinal_(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** Is `base` (ymd) a raw (un-shifted) occurrence of rule r? */
function isBaseOccurrence_(r, base) {
  if (base < r.start) return false;
  if (r.end && base > r.end) return false;
  const y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7)), d = Number(base.slice(8, 10));
  const wd = isoWeekday_(base);
  const domTarget = function () { const dim = daysInMonth_(y, m); return r.monthDay === 'L' ? dim : Math.min(r.monthDay, dim); };
  const monthsFromStart = (y - Number(r.start.slice(0, 4))) * 12 + (m - Number(r.start.slice(5, 7)));
  switch (r.freq) {
    case 'D': return true;
    case 'W': return r.weekdays.indexOf(wd) >= 0;
    case 'F': {
      if (r.weekdays.indexOf(wd) < 0) return false;
      const startMonday = dayNum_(r.start) - (isoWeekday_(r.start) - 1);
      return Math.floor((dayNum_(base) - startMonday) / 7) % 2 === 0;
    }
    case 'M': return d === domTarget();
    case 'N': {
      if (r.weekdays.indexOf(wd) < 0) return false;
      if (r.monthDay === 5) return d + 7 > daysInMonth_(y, m);   // last <weekday> of the month
      return Math.ceil(d / 7) === r.monthDay;                     // 1st..4th <weekday> of the month
    }
    case 'Q': return monthsFromStart % 3 === 0 && d === domTarget();
    case 'H': return monthsFromStart % 6 === 0 && d === domTarget();
    case 'Y': return monthsFromStart % 12 === 0 && d === domTarget();
  }
  return false;
}

/** Due dates (ymd, sorted, unique) of rule r falling within [from, to]. */
function occurrences_(r, from, to, hol) {
  // Exact old-system dates first (until fixedUntil), then the rule for everything after.
  if (r.fixed && r.fixed.length && r.fixedUntil) {
    const res = {};
    r.fixed.forEach(function (d) {
      // exact old dates stay as they are (incl. Sundays the old sheet planned); only a holiday added AFTER the import moves them
      const due = r.fixedExact ? ((hol[d] && !(r.holBase && r.holBase[d])) ? prevWorkingDay_(d, hol, r.off) : d)
        : (isWorkingDay_(d, hol, r.off) ? d : prevWorkingDay_(d, hol, r.off));   // (older data) a holiday added later still moves it
      if (due >= from && due <= to && (!r.end || due <= r.end)) res[due] = 1;
    });
    if (to > r.fixedUntil) {
      const rest = occurrences_({ freq: r.freq, weekdays: r.weekdays, monthDay: r.monthDay, start: r.start, end: r.end, off: r.off }, from > r.fixedUntil ? from : addDays_(r.fixedUntil, 1), to, hol);
      rest.forEach(function (d) { if (d > r.fixedUntil) res[d] = 1; });
    }
    return Object.keys(res).sort();
  }
  const out = {};
  // scan a little outside the window: a base date just after `to` can move back into it
  for (let n = dayNum_(from) - 3, end = dayNum_(to) + 21; n <= end; n++) {
    const base = fromDayNum_(n);
    if (!isBaseOccurrence_(r, base)) continue;
    let due;
    if (r.freq === 'D') { if (!isWorkingDay_(base, hol, r.off)) continue; due = base; }
    else {
      due = prevWorkingDay_(base, hol, r.off);                      // old-system rule: weekly off / holiday → previous working day
      if (due < r.start) due = nextWorkingDay_(base, hol, r.off);   // never before the start date
    }
    if (due >= from && due <= to) out[due] = 1;
  }
  return Object.keys(out).sort();
}

function schActive_(s) { return String(s.Active).toUpperCase() === 'TRUE' || s.Active === true; }

function schToClient_(s, hol, today, emp) {
  const r = ruleOf_(s, emp);
  let next = '';
  if (schActive_(s)) { const o = occurrences_(r, today, addDays_(today, 400), hol); next = o[0] || ''; }
  return {
    id: String(s.ScheduleID), empId: String(s.EmpID), name: s.Name, email: s.Email, dept: s.Department, task: s.Task,
    freq: r.freq, weekdays: r.weekdays, monthDay: r.monthDay, start: r.start, end: r.end,
    active: schActive_(s), deleted: String(s.Active) === 'Deleted', ended: String(s.Active) === 'Ended',
    desc: describeRule_(r) + (r.fixed.length && r.fixedUntil >= today ? ' · old dates kept till ' + Utilities.formatDate(parseYmd_(r.fixedUntil, '12:00'), APP.TZ, 'dd/MM/yyyy') : ''),
    next: next, notes: s.Notes || '',
    created: stamp_(s.CreatedAt),
  };
}

function clToClient_(c) {
  return {
    id: String(c['Task ID']), empId: String(c.EmpID), name: c.Name, email: c['Email of Person Accountable'],
    dept: c.Department, task: c.Task, freq: c.Freq, due: String(c.DueDay || ymd_(c.Planned)), planned: stamp_(c.Planned),
    actual: stamp_(c.Actual), status: c.Status, sch: String(c.ScheduleID), onTime: c.OnTime || '',
    delay: c.DelayDays === '' ? '' : Number(c.DelayDays), by: c.CompletedBy || '', proof: c.ProofURL || '', remarks: c.Remarks || '',
    movedFrom: c.MovedFrom ? String(c.MovedFrom) : '', deleted: stamp_(c.DeletedAt), deletedReason: c.DeletedReason || '', prevStatus: c.PrevStatus || '',
    proofChoice: c.ProofChoice || '',
  };
}

/* ---------------------------- generation / resync ---------------------------- */

/**
 * Makes the Checklist sheet match the rules for [today … today+horizon]:
 *   • adds missing occurrences
 *   • removes PENDING future occurrences that no longer match (schedule edited, paused, holiday added/removed)
 * Completed rows are never touched. Idempotent — safe to run any number of times.
 * Returns the list of newly created rows.
 */
function syncChecklist_(onlyScheduleId) {
  const today = todayYmd_();
  const to = addDays_(today, APP.CHECKLIST_HORIZON_DAYS);
  const hol = holidaySet_();
  const schedules = readAll_(SHEET.SCH).filter(function (s) { return !onlyScheduleId || String(s.ScheduleID) === String(onlyScheduleId); });
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });

  const bySchedule = Object.create(null);
  const existing = {};           // sch|due → row obj
  const toDelete = [];
  const rows = readAll_(SHEET.CL);
  rows.forEach(function (c) {
    const due = String(c.DueDay || ymd_(c.Planned));
    (bySchedule[c.ScheduleID] || (bySchedule[c.ScheduleID] = [])).push(c);
    existing[String(c.ScheduleID) + '|' + due] = c;
    if (c.MovedFrom) existing[String(c.ScheduleID) + '|' + String(c.MovedFrom)] = c;   // moved by Edit → its original slot stays "taken"
  });

  const create = [];
  schedules.forEach(function (s) {
    const sid = String(s.ScheduleID);
    const emp = emps[String(s.EmpID)];
    const live = schActive_(s) && emp && isActive_(emp);
    const expected = live ? occurrences_(ruleOf_(s, emp || null), today, to, hol) : [];
    const expSet = {};
    expected.forEach(function (d) { expSet[d] = 1; });
    const importedDates = new Set(String(s.FixedDates || '').split(','));
    // remove stale pending occurrences (today and future only)
    (bySchedule[sid] || []).forEach(function (c) {
      if (c.Status !== 'Pending' || c.MovedFrom) return;   // a hand-moved item is kept
      const due = String(c.DueDay || ymd_(c.Planned));
      if (importedDates.has(due) && (!onlyScheduleId || live)) return;
      if (due >= today && !expSet[due]) toDelete.push(c._row);
    });
    expected.forEach(function (due) {
      if (existing[sid + '|' + due]) return;
      create.push({ s: s, emp: emp, due: due });
    });
  });

  toDelete.sort(function (a, b) { return b - a; }).forEach(function (r) { sh_(SHEET.CL).deleteRow(r); });

  if (!create.length) return [];
  const ids = nextSeq_('CL_SEQ', create.length);
  const now = new Date();
  const objs = create.map(function (x, i) {
    return {
      'Task ID': ids[i], Name: x.emp.ChecklistName || x.emp.Name, 'Email of Person Accountable': x.emp.Email,
      Department: x.s.Department || x.emp.Department, Task: x.s.Task, Freq: String(x.s.Freq).toUpperCase(),
      Planned: parseYmd_(x.due, dueTimeOf_(x.s)), Actual: '', Status: 'Pending',
      ScheduleID: String(x.s.ScheduleID), EmpID: String(x.emp.EmpID), DueDay: x.due, CreatedAt: now,
    };
  });
  appendRows_(SHEET.CL, objs);
  return objs;
}

function reshiftChecklistForHolidays_() { syncChecklist_(null); }

/* ---------------------------------- API ---------------------------------- */

function scheduleFromForm_(f, emp) {
  const r = {
    freq: String(f.freq || '').toUpperCase(),
    weekdays: (f.weekdays || []).map(Number).filter(function (n) { return n >= 1 && n <= 7; }).sort(),
    monthDay: String(f.freq || '').toUpperCase() === 'N' ? Number(f.nth || 1) : (String(f.monthDay || '').toUpperCase() === 'L' ? 'L' : Number(f.monthDay || String(f.start || '').slice(8, 10) || 1)),
    start: String(f.start || ''),
    end: String(f.end || ''),
  };
  validateRule_(r);
  const task = String(f.task || '').trim();
  if (!task) throw new Error('Task description is required.');
  if (task.length > 1500) throw new Error('Task is too long (max 1500 characters).');
  return {
    EmpID: emp.EmpID, Name: emp.ChecklistName || emp.Name, Email: emp.Email,
    Department: String(f.dept || emp.Department || '').trim(), Task: task, Freq: r.freq,
    Weekdays: r.weekdays.join(','), MonthDay: (r.freq === 'M' || r.freq === 'N' || r.freq === 'Q' || r.freq === 'H' || r.freq === 'Y') ? String(r.monthDay) : '',
    StartDate: parseYmd_(r.start), EndDate: r.end ? parseYmd_(r.end) : '', Notes: String(f.notes || '').trim().slice(0, 500),
    _rule: r,
  };
}

function api_previewSchedule(token, f) {
  requireAdmin_(token);
  const r = {
    freq: String(f.freq || '').toUpperCase(), weekdays: (f.weekdays || []).map(Number),
    monthDay: String(f.freq || '').toUpperCase() === 'N' ? Number(f.nth || 1) : (String(f.monthDay || '').toUpperCase() === 'L' ? 'L' : Number(f.monthDay || String(f.start || '').slice(8, 10) || 1)),
    start: String(f.start || ''), end: String(f.end || ''),
  };
  try { r.off = weekOffOf_(f.empId ? getEmployee_(f.empId) : null);
  validateRule_(r); } catch (e) { return { error: e.message, dates: [] }; }
  const today = todayYmd_();
  const from = r.start > today ? r.start : today;
  const hol = holidaySet_();
  // preview (9 Dec 2026: was 6 dates): Monthly / Quarterly / Half-yearly / Yearly → every date of the next 12 months;
  // Daily / Weekly / Fortnightly → the next 12 dates (a whole year of them would be too long a list)
  const longRule = ['M', 'Q', 'H', 'Y'].indexOf(r.freq) >= 0;
  const dates = occurrences_(r, from, addDays_(from, longRule ? 364 : 400), hol).slice(0, longRule ? 13 : 12);
  return { desc: describeRule_(r), dates: dates };
}

/** f = { empId, task, freq, weekdays:[1..7], monthDay, start, end, dept, notes } */
function api_addSchedule(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const emp = getEmployee_(f.empId);
    if (!emp || !isActive_(emp)) throw new Error('Please select a valid, active employee.');
    if (!isEmail_(emp.Email)) throw new Error(emp.Name + ' has no valid email. Add it in Settings → Employees first.');
    const rec = scheduleFromForm_(f, emp);
    const rule = rec._rule; delete rec._rule;
    const id = (f.company === 'Alco' ? 'ALCO-S' : 'S') + nextSeq_('SCH_SEQ', 1)[0];
    rec.ScheduleID = id; rec.Active = true; rec.CreatedAt = new Date(); rec.UpdatedAt = new Date();
    appendRows_(SHEET.SCH, [rec]);
    const created = syncChecklist_(id);
    if (autoMail_()) enqueue_([{ emp: emp, kind: 'CL_ASSIGN', ref: id }]);   // new-task email (28 Dec 2026)
    log_('App', 'SCH_ADD', id, emp.Name + ' · ' + describeRule_(rule) + ' · ' + rec.Task);
    return { ok: true, id: id, created: created.length };
  });
}

function api_updateSchedule(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.SCH, f.id);
    if (!row) throw new Error('Schedule not found.');
    const old = getObj_(SHEET.SCH, row);
    const emp = getEmployee_(f.empId || old.EmpID);
    if (!emp) throw new Error('Employee not found.');
    const rec = scheduleFromForm_(f, emp);
    delete rec._rule;
    rec.UpdatedAt = new Date();
    // If the repeat rule itself was changed, the copied old-system dates no longer apply → the new rule is used from now on.
    const sig = function (x) { const r = ruleOf_(x); return [r.freq, r.weekdays.join(','), r.monthDay, r.start, r.end].join('|'); };
    if (sig(old) !== sig(rec)) { rec.FixedDates = ''; rec.FixedUntil = ''; }
    updateObj_(SHEET.SCH, row, rec);
    // pending future occurrences: refresh text / person, then resync dates.
    // A new person also takes over the overdue (still pending) dates, so the EM Score counts them for the new doer (9 Dec 2026).
    const personChanged = String(emp.EmpID) !== String(old.EmpID);
    readAll_(SHEET.CL).forEach(function (c) {
      if (String(c.ScheduleID) !== String(f.id) || c.Status !== 'Pending') return;
      if (String(c.DueDay) >= todayYmd_()) {
        updateObj_(SHEET.CL, c._row, { Task: rec.Task, Name: rec.Name, 'Email of Person Accountable': rec.Email, EmpID: String(emp.EmpID), Department: rec.Department, Freq: rec.Freq });
      } else if (personChanged) {
        updateObj_(SHEET.CL, c._row, { Name: rec.Name, 'Email of Person Accountable': rec.Email, EmpID: String(emp.EmpID) });
      }
    });
    syncChecklist_(f.id);
    if (autoMail_() && isActive_(emp) && isEmail_(emp.Email) && (personChanged || sig(old) !== sig(rec))) enqueue_([{ emp: emp, kind: personChanged ? 'CL_ASSIGN' : 'CL_REVISE', ref: f.id }]);
    log_('App', 'SCH_EDIT', f.id, rec.Task);
    return true;
  });
}

function api_setScheduleActive(token, id, active) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.SCH, id);
    if (!row) throw new Error('Schedule not found.');
    const wasDeleted = String(getObj_(SHEET.SCH, row).Active) === 'Deleted';
    updateObj_(SHEET.SCH, row, { Active: !!active, UpdatedAt: new Date() });
    if (active && wasDeleted) restoreSchItems_(id);
    syncChecklist_(id);
    log_('App', active ? 'SCH_RESUME' : 'SCH_PAUSE', id, '');
    return true;
  });
}

const SCH_DEL_TAG = 'Recurring task deleted';

/** The dates of one recurring task: upcoming = pending from today on (removed with the rule); history = done, missed or overdue ones. */
function schItems_(id, rows) {
  const today = todayYmd_();
  const up = [], hist = [];
  (rows || readAll_(SHEET.CL)).forEach(function (c) {
    if (String(c.ScheduleID) !== String(id) || ['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) return;
    (c.Status === 'Pending' && String(c.DueDay || ymd_(c.Planned)) >= today ? up : hist).push(c);
  });
  return { up: up, hist: hist };
}

/**
 * Delete a recurring task (the master row of the ZV / ALCO checklist) = every date of it at once.
 *   Always: the rule stops and its upcoming dates are removed.
 *   opts.past: its done / missed / overdue dates are deleted too (Status "Cancelled", kept for audit, out of the EM Score) — needs a reason.
 *   opts.preview: only count, change nothing.
 * Restore (Recurring Tasks → Deleted → Restore) brings back the rule and the dates deleted with it.
 */
function api_deleteSchedule(token, id, opts) {
  requireAdmin_(token);
  opts = opts || {};
  const ids = (Array.isArray(id) ? id : [id]).map(String).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!ids.length) throw new Error('No recurring task selected.');
  if (ids.length > 500) throw new Error('Maximum 500 recurring tasks at once.');
  const reason = String(opts.reason || '').trim().slice(0, 300);
  const rowsOf = function () {
    return ids.map(function (x) { const row = findRow_(SHEET.SCH, x); if (!row) throw new Error('Recurring task not found — refresh the page.'); return { id: x, row: row, s: getObj_(SHEET.SCH, row) }; });
  };
  if (opts.preview) {
    const list = rowsOf(), all = readAll_(SHEET.CL);
    let up = 0, hist = 0;
    list.forEach(function (r) { const it = schItems_(r.id, all); up += it.up.length; hist += it.hist.length; });
    const s = list[0].s;
    return { id: ids[0], count: ids.length, task: s.Task, name: s.Name, desc: describeRule_(ruleOf_(s)), upcoming: up, history: hist, deleted: String(s.Active) === 'Deleted' };
  }
  return withLock_(function () {
    const list = rowsOf(), all = readAll_(SHEET.CL);
    const its = list.map(function (r) { return schItems_(r.id, all); });
    const hist = its.reduce(function (n, it) { return n + it.hist.length; }, 0);
    if (opts.past && hist && reason.length < 3) throw new Error('Please write a reason — deleting past dates changes the EM Score.');
    let up = 0, past = 0;
    const now = new Date();
    // past dates first (rows stay where they are), then the rule stops and its upcoming rows are removed
    list.forEach(function (r, i) {
      const it = its[i];
      up += it.up.length;
      if (opts.past) it.hist.forEach(function (c) { updateObj_(SHEET.CL, c._row, { Status: 'Cancelled', PrevStatus: c.Status, DeletedAt: now, DeletedReason: SCH_DEL_TAG + (reason ? ': ' + reason : '') }); });
      if (opts.past) past += it.hist.length;
      updateObj_(SHEET.SCH, r.row, { Active: 'Deleted', UpdatedAt: now });
      log_('App', 'SCH_DELETE', r.id, it.up.length + ' upcoming removed' + (opts.past ? ' · ' + it.hist.length + ' past deleted' : '') + (reason ? ' · ' + reason : ''));
    });
    list.forEach(function (r) { syncChecklist_(r.id); });
    return { ok: true, count: list.length, upcoming: up, past: past };
  });
}

/** Restore of a deleted rule: the past dates deleted together with it come back with their old status. */
function restoreSchItems_(id) {
  const today = todayYmd_();
  let n = 0;
  readAll_(SHEET.CL).forEach(function (c) {
    if (String(c.ScheduleID) !== String(id) || c.Status !== 'Cancelled' || String(c.DeletedReason || '').indexOf(SCH_DEL_TAG) !== 0) return;
    const back = ['Completed', 'Not Done'].indexOf(String(c.PrevStatus)) >= 0 ? String(c.PrevStatus) : 'Pending';
    if (back === 'Pending' && String(c.DueDay || ymd_(c.Planned)) >= today) return;   // upcoming dates are made again by the rule
    updateObj_(SHEET.CL, c._row, { Status: back, PrevStatus: '', DeletedAt: '', DeletedReason: '', Remarks: (c.Remarks ? c.Remarks + ' | ' : '') + 'Restored ' + stamp_(new Date()) });
    n++;
  });
  return n;
}

/** proofChoice = the employee's Yes / No answer (workspace); from the admin app it is 'Yes' when a proof is attached, else blank */
function completeChecklist_(id, by, remarks, proof, mustBeEmpId, proofChoice) {
  let row = findRow_(SHEET.CL, id);
  if (!row) throw new Error('Checklist task not found.');
  let c = getObj_(SHEET.CL, row);
  if (mustBeEmpId && String(c.EmpID) !== String(mustBeEmpId)) throw new Error('This task is not assigned to you.');
  if (c.Status === 'Completed') return clToClient_(c);   // a second click (the first one was slow) → already done, no error
  if (c.Status !== 'Pending') throw new Error('Already marked ' + c.Status + '.');
  const proofFile = proof ? saveProof_(proof, 'CL-' + id, c.Name) : null;
  return withLock_(function () {
    row = findRow_(SHEET.CL, id);
    c = getObj_(SHEET.CL, row);
    if (c.Status !== 'Pending') { if (proofFile) proofFile.setTrashed(true); if (c.Status === 'Completed') return clToClient_(c); throw new Error('Already marked ' + c.Status + '.'); }
    const now = new Date();
    const due = String(c.DueDay || ymd_(c.Planned));
    const delay = dayNum_(ymd_(now)) - dayNum_(due);
    updateObj_(SHEET.CL, row, {
      Actual: now, Status: 'Completed', OnTime: delay <= 0 ? 'Yes' : 'No', DelayDays: Math.max(0, delay),
      CompletedBy: by, ProofURL: proofFile ? proofFile.getUrl() : '', Remarks: String(remarks || '').slice(0, 1000),
      ProofChoice: proofChoice || (proofFile ? 'Yes' : ''),
    });
    log_(by, 'CL_DONE', id, (delay <= 0 ? 'on time' : delay + ' day(s) late'));
    return clToClient_(getObj_(SHEET.CL, row));
  });
}

function api_completeChecklist(token, f) {
  requireAdmin_(token);
  return completeChecklist_(f.id, 'App', f.remarks, f.proof, null);
}

function api_reopenChecklist(token, id) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.CL, id);
    if (!row) throw new Error('Not found.');
    const c = getObj_(SHEET.CL, row);
    if (c.Status !== 'Completed') throw new Error('Only completed items can be reopened.');
    updateObj_(SHEET.CL, row, { Actual: '', Status: 'Pending', OnTime: '', DelayDays: '', CompletedBy: '', ProofChoice: '', Remarks: (c.Remarks ? c.Remarks + ' | ' : '') + 'Reopened ' + stamp_(new Date()) });
    log_('App', 'CL_REOPEN', id, '');
    return true;
  });
}

/* ------------------------- one checklist item: edit / delete / restore ------------------------- */

/**
 * Edit ONE checklist item (not the recurring rule — use Recurring Tasks for that).
 *   Pending / Not Done → task text, doer, due date.  Completed → also the done date (on time / days late recalculated).
 * A change that affects the EM Score (past due date, done date, doer of a scored item) needs a reason.
 * f = { id, task, empId, due, actualDate?, reason? }
 */
function api_editChecklistItem(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.CL, f.id);
    if (!row) throw new Error('Checklist task not found.');
    const c = getObj_(SHEET.CL, row);
    if (['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) throw new Error('This item is ' + c.Status + ' — it cannot be edited' + (c.Status === 'Cancelled' ? ' (restore it first).' : '.'));
    const today = todayYmd_();
    const task = String(f.task || '').trim();
    if (!task) throw new Error('Task description is required.');
    if (task.length > 1500) throw new Error('Task is too long (max 1500 characters).');
    const oldDue = String(c.DueDay || ymd_(c.Planned));
    const due = String(f.due || oldDue);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('Due date is not valid.');
    parseYmd_(due);
    const emp = getEmployee_(f.empId || c.EmpID);
    if (!emp) throw new Error('Please select a valid employee.');
    const empChanged = String(emp.EmpID) !== String(c.EmpID);
    if (empChanged && !isActive_(emp)) throw new Error(emp.Name + ' is inactive — choose an active employee.');
    const dueChanged = due !== oldDue;
    const done = c.Status === 'Completed';
    const oldAct = done ? ymd_(c.Actual) : '';
    const act = done ? String(f.actualDate || oldAct) : '';
    if (done && !/^\d{4}-\d{2}-\d{2}$/.test(act)) throw new Error('Done date is not valid.');
    if (done && act > today) throw new Error('Done date cannot be in the future.');
    const scored = done || oldDue < today || due < today;   // only items that are (or become) due before today are in the EM Score
    const scoreChange = (dueChanged || (done && act !== oldAct) || empChanged) && scored;
    const reason = String(f.reason || '').trim();
    if (scoreChange && reason.length < 3) throw new Error('Please write a reason — this change affects the EM Score.');
    if (dueChanged && c.ScheduleID) {
      const clash = readAll_(SHEET.CL).some(function (x) { return x._row !== row && String(x.ScheduleID) === String(c.ScheduleID) && String(x.DueDay) === due && x.Status !== 'Cancelled'; });
      if (clash) throw new Error('This recurring task already has an entry on ' + fmtShortY_(due) + '.');
    }
    const keepTime = c.Planned instanceof Date ? Utilities.formatDate(c.Planned, APP.TZ, 'HH:mm') : APP.CHECKLIST_DUE_TIME;   // a moved item keeps its due time
    const patch = { Task: task, DueDay: due, Planned: parseYmd_(due, keepTime), EmpID: String(emp.EmpID), Name: emp.ChecklistName || emp.Name, 'Email of Person Accountable': emp.Email };
    if (dueChanged && c.ScheduleID && !c.MovedFrom) patch.MovedFrom = oldDue;
    if (done) {
      if (act !== oldAct) { const keep = c.Actual instanceof Date ? Utilities.formatDate(c.Actual, APP.TZ, 'HH:mm') : '18:00'; patch.Actual = parseYmd_(act, keep); }
      const delay = dayNum_(act) - dayNum_(due);
      patch.OnTime = delay <= 0 ? 'Yes' : 'No';
      patch.DelayDays = Math.max(0, delay);
    }
    if (scoreChange) patch.Remarks = (c.Remarks ? c.Remarks + ' | ' : '') + 'Edited ' + stamp_(new Date()) + ': ' + reason.slice(0, 300);
    updateObj_(SHEET.CL, row, patch);
    if (autoMail_() && c.Status === 'Pending' && (dueChanged || empChanged) && due >= today && isActive_(emp) && isEmail_(emp.Email))
      enqueue_([{ emp: emp, kind: 'CL_MOVED', ref: c['Task ID'], payload: dueChanged && !empChanged ? { oldDue: oldDue } : {} }]);
    log_('App', 'CL_EDIT', String(c['Task ID']), (empChanged ? c.Name + ' → ' + (emp.ChecklistName || emp.Name) + ' · ' : '') + (dueChanged ? oldDue + ' → ' + due + ' · ' : '') + (done && act !== oldAct ? 'done ' + oldAct + ' → ' + act + ' · ' : '') + (reason ? 'reason: ' + reason + ' · ' : '') + task.slice(0, 60));
    return clToClient_(getObj_(SHEET.CL, row));
  });
}

/** Delete checklist item(s) = Status "Cancelled" (kept for audit, out of every list and the EM Score). Restore puts them back. */
function api_deleteChecklistItems(token, ids, reason) {
  requireAdmin_(token);
  const want = (Array.isArray(ids) ? ids : [ids]).map(String).filter(function (v, i, a) { return v && a.indexOf(v) === i; });
  if (!want.length) throw new Error('No checklist task selected.');
  if (want.length > 2000) throw new Error('Maximum 2000 items at once.');
  reason = String(reason || '').trim().slice(0, 300);
  return withLock_(function () {
    const today = todayYmd_();
    const set = {};
    want.forEach(function (i) { set[i] = 1; });
    const hit = readAll_(SHEET.CL).filter(function (c) { return set[String(c['Task ID'])]; });
    if (hit.length !== Object.keys(set).length) throw new Error('Some checklist tasks were not found — refresh the page.');
    hit.forEach(function (c) {
      if (['Pending', 'Completed', 'Not Done'].indexOf(String(c.Status)) < 0) throw new Error('"' + String(c.Task).slice(0, 40) + '" is ' + c.Status + ' — it cannot be deleted.');
      if ((c.Status !== 'Pending' || String(c.DueDay) < today) && reason.length < 3) throw new Error('Please write a reason — deleting a done, missed or overdue item changes the EM Score.');
    });
    const now = new Date();
    hit.forEach(function (c) { updateObj_(SHEET.CL, c._row, { Status: 'Cancelled', PrevStatus: c.Status, DeletedAt: now, DeletedReason: reason || 'Deleted in app' }); });
    log_('App', 'CL_DELETE', want.slice(0, 20).join(','), hit.length + ' item(s)' + (reason ? ' · ' + reason : ''));
    return { deleted: hit.length };
  });
}

function api_restoreChecklistItem(token, id) {
  requireAdmin_(token);
  return withLock_(function () {
    const row = findRow_(SHEET.CL, id);
    if (!row) throw new Error('Not found.');
    const c = getObj_(SHEET.CL, row);
    if (c.Status !== 'Cancelled') throw new Error('Only deleted items can be restored.');
    const due = String(c.DueDay || ymd_(c.Planned));
    if (c.ScheduleID && readAll_(SHEET.CL).some(function (x) { return x._row !== row && String(x.ScheduleID) === String(c.ScheduleID) && String(x.DueDay) === due && x.Status !== 'Cancelled'; }))
      throw new Error('This recurring task already has another entry on ' + fmtShortY_(due) + ' — delete or move that one first.');
    const back = ['Completed', 'Not Done'].indexOf(String(c.PrevStatus)) >= 0 ? String(c.PrevStatus) : 'Pending';
    updateObj_(SHEET.CL, row, { Status: back, PrevStatus: '', DeletedAt: '', DeletedReason: '', Remarks: (c.Remarks ? c.Remarks + ' | ' : '') + 'Restored ' + stamp_(new Date()) });
    log_('App', 'CL_RESTORE', id, back);
    return { status: back };
  });
}


/** Every EmpID that is this person (main ID + a second ID of the same person, EM_SAME_PERSON). */
function personIds_(empId) {
  const main = String(emPersonId_(empId)), out = [main];
  Object.keys(EM_SAME_PERSON).forEach(function (k) { if (EM_SAME_PERSON[k] === main) out.push(k); });
  return out;
}

/** Open work of a person (all their IDs): pending Delegation tasks, pending checklist items, recurring checklist tasks (running + paused). */
function openWork_(empId) {
  const ids = personIds_(empId), mine = function (x) { return ids.indexOf(String(x.EmpID)) >= 0; };
  const sch = readAll_(SHEET.SCH).filter(mine);
  return {
    del: readAll_(SHEET.DEL).filter(function (t) { return mine(t) && (t.Status === 'Pending' || t.Status === 'On Hold'); }).length,
    cl: readAll_(SHEET.CL).filter(function (c) { return mine(c) && c.Status === 'Pending'; }).length,
    sch: sch.length, schActive: sch.filter(function (x) { return x.Active === true || String(x.Active).toUpperCase() === 'TRUE'; }).length,
  };
}
function openWorkCount_(w) { return w.del + w.cl + w.sch; }

/**
 * Someone leaves: ALL their open work goes to another person — pending Delegation tasks, pending checklist items
 * and every recurring checklist task. Completed / cancelled tasks stay with the person who did them (history and
 * past EM Scores do not change). No lock here: callers hold it.
 */
function transferWork_(fromId, toId, why) {
  const from = getEmployee_(String(fromId)), to = getEmployee_(String(toId));
  if (!from || !to) throw new Error('Employee not found.');
  const ids = personIds_(from.EmpID);
  if (ids.indexOf(String(emPersonId_(to.EmpID))) >= 0) throw new Error('Choose a different person to take over the tasks.');
  if (!isActive_(to)) throw new Error(to.Name + ' is inactive — choose an active employee.');
  const mine = function (x) { return ids.indexOf(String(x.EmpID)) >= 0; };
  const out = { del: 0, cl: 0, sch: 0, to: to.Name, toId: String(to.EmpID) }, today = todayYmd_();
  const dn = to.DelegationName || to.Name, cn = to.ChecklistName || to.Name;
  if (openWorkCount_(openWork_(from.EmpID)) && !isEmail_(to.Email)) throw new Error(to.Name + ' has no valid email. Add it in Employees first.');
  readAll_(SHEET.DEL).forEach(function (t) {
    if (!mine(t) || (t.Status !== 'Pending' && t.Status !== 'On Hold')) return;   // held tasks move too, still on hold
    updateObj_(SHEET.DEL, t._row, { EmpID: to.EmpID, Name: to.Name, DelegationName: dn, Phone: to.Phone, Email: to.Email, ReminderSentAt: '' });
    out.del++;
  });
  readAll_(SHEET.SCH).forEach(function (x) {
    if (!mine(x)) return;
    updateObj_(SHEET.SCH, x._row, { EmpID: String(to.EmpID), Name: cn, Email: to.Email, UpdatedAt: new Date() });
    out.sch++;
  });
  readAll_(SHEET.CL).forEach(function (c) {
    if (!mine(c) || c.Status !== 'Pending') return;
    updateObj_(SHEET.CL, c._row, { EmpID: String(to.EmpID), Name: cn, 'Email of Person Accountable': to.Email });
    out.cl++;
  });
  log_('App', 'TASKS_TRANSFER', String(from.EmpID) + ' → ' + String(to.EmpID), from.Name + ' → ' + to.Name + ': ' + out.del + ' delegation, ' + out.cl + ' checklist item(s), ' + out.sch + ' recurring task(s)' + (why ? ' · ' + why : ''));
  return out;
}

/** Server CLI (used once, 9 Dec 2026):  node cli.js run reassignChecklistPerson_ '"ID-35"' '"ID-49"' '"reason"' */
function reassignChecklistPerson_(fromId, toId, why) {
  return withLock_(function () { return transferWork_(fromId, toId, why); });
}

/** Employees / EM dashboard → "Remove" or "Delete": what is still open, shown before choosing who takes over. */
function api_openWork(token, empId) {
  requireAdmin_(token);
  return openWork_(empId);
}
