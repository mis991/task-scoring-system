/**
 * EMAIL ENGINE — ONE email per person per run, with ALL of that person's tasks in it
 * ------------------------------------------------
 * Every email goes through the EmailQueue sheet. Right before an email is sent, it is VERIFIED against the
 * live data, so nobody can ever get a wrong email:
 *   1. the person still exists and is active
 *   2. the person's CURRENT email is valid (an email corrected after queueing is used automatically)
 *   3. an inbox shared by several active people gets ONE combined email that lists every task under the
 *      name of the person it belongs to (never a single-name email that could reach the wrong person)
 *   4. the task still belongs to THIS person (a re-assigned task never reaches the old person)
 *   5. the task is still pending (done / shifted / cancelled → skipped)
 *   6. a reminder is still in its 0–2-days window (date changed → skipped; it is re-planned)
 *   7. a checklist reminder is for TODAY
 * The email text (task, planned date…) is built from the live task at send time — never from old copies.
 * Anything that fails a check is not sent and gets a clear reason: "Held" (fix needed) or "Skipped" (not needed).
 * Held emails are released automatically when the person's email is fixed / confirmed.
 *
 * Reminder rules (calendar days, IST):
 *   Delegation → new-task email when added / re-assigned / date changed; date-revised email on Revise
 *              → reminder 2 days before the planned date (morning run, default 9:00); catch-up next morning
 *                if a run was missed; tasks added in the app with ≤ 2 days left only get the new-task email
 *   Checklist  → email when a recurring task is added, its dates change or one date is moved
 *   Daily email (28 Dec 2026, DAILY_MAIL) → at the morning hour ONE email per person with everything that waits: overdue, due today
 *                (Checklist, Delegation, FMS) and Delegation due in the next 2 days. While it is on, it replaces the 2-day reminder.
 *   Two switches (Settings → Emails): AUTO_MAIL = new-task emails, DAILY_MAIL = the daily email
 * Priority when the daily Gmail limit is reached: reminders → revisions → new tasks → checklist; the rest
 * waits in the queue ("Daily limit — waiting") and goes as soon as the limit resets.
 */

const KIND_PRIORITY = { DEL_REMIND: 1, DEL_REVISE: 2, DEL_ASSIGN: 3, DEL_NUDGE: 4, DAILY: 4, CL_TODAY: 5, CL_NUDGE: 5, CL_ASSIGN: 6, CL_REVISE: 6, CL_MOVED: 6 };
const KIND_LABEL = { DEL_REMIND: '2-day reminder', DEL_REVISE: 'Date revised', DEL_ASSIGN: 'New task', DEL_NUDGE: 'Follow-up (manual)', CL_TODAY: 'Checklist — due today', CL_NUDGE: 'Checklist reminder (manual)', CL_ASSIGN: 'New checklist task', DAILY: 'Daily task email', CL_REVISE: 'Checklist dates changed', CL_MOVED: 'Checklist date changed' };

/** items: [{emp, kind, ref, payload}] — caller should hold the script lock. Same kind + task already waiting → not queued twice. */
function enqueue_(items) {
  if (!items || !items.length) return 0;
  const waiting = {};
  readAll_(SHEET.QUEUE).forEach(function (q) { if (q.Status === 'Queued' || q.Status === 'Held') waiting[q.Kind + '|' + q.RefID + '|' + q.EmpID] = 1; });
  const now = new Date();
  const rows = [];
  items.forEach(function (i) {
    if (!i.emp) return;
    const k = i.kind + '|' + String(i.ref || '') + '|' + String(i.emp.EmpID);
    if (waiting[k]) return;
    waiting[k] = 1;
    rows.push({
      QueueID: Utilities.getUuid().slice(0, 13), EmpID: String(i.emp.EmpID), To: String(i.emp.Email || '').trim(), Name: i.emp.Name,
      Kind: i.kind, RefID: String(i.ref || ''), Payload: JSON.stringify(i.payload || {}), CreatedAt: now, Status: 'Queued',
    });
  });
  appendRows_(SHEET.QUEUE, rows);
  return rows.length;
}

/* ================================ JOBS (triggers) ================================ */

/** 1 AM — create checklist occurrences for the next 7 days, tidy the queue. */
function nightlyJob() {
  withLock_(function () { syncChecklist_(null); });
  try { trimQueue_(); } catch (e) { console.error(e); }
  try { writeEmSheets_(); } catch (e) { console.error(e); }   // EM Score tabs (last week / this week / month)
}

/** Every 10 min — send whatever is queued. */
function queueJob() {
  try { fmsRefresh_({}); } catch (e) { console.error(e); }   // FMS sheets (D2C / Hiring / Firing) → FmsSteps, at most every 9 minutes
  try { emSyncIfDirty_(); } catch (e) { console.error(e); }   // EM Score tabs + live sheet, only when something changed
  const s = SpreadsheetApp.getActive().getSheetByName(SHEET.QUEUE);
  if (!s || s.getLastRow() < 2) return;
  const statuses = s.getRange(2, COLS.EmailQueue.indexOf('Status') + 1, s.getLastRow() - 1, 1).getValues();
  if (!statuses.some(function (r) { return r[0] === 'Queued'; })) return;
  flushQueue_({ max: MAIL_BATCH });
}

/** The server sends in small batches (every 30 seconds while emails wait): sending blocks the app, so 40 emails at once would freeze it. */
const MAIL_BATCH = 2;
function mailBatchJob() {
  const s = SpreadsheetApp.getActive().getSheetByName(SHEET.QUEUE);
  if (!s || s.getLastRow() < 2) return;
  const statuses = s.getRange(2, COLS.EmailQueue.indexOf('Status') + 1, s.getLastRow() - 1, 1).getValues();
  if (!statuses.some(function (r) { return r[0] === 'Queued'; }) || MailApp.getRemainingDailyQuota() < 1) return;
  // new-task emails wait for the 10-minute run, so tasks added one after another reach the person as ONE email
  const old = Date.now() - 10 * 60000;
  const ids = readAll_(SHEET.QUEUE).filter(function (q) { return q.Status === 'Queued' && (q.Kind === 'DAILY' || !(q.CreatedAt instanceof Date) || q.CreatedAt.getTime() < old); }).map(function (q) { return String(q.QueueID); });
  if (ids.length) flushQueue_({ max: MAIL_BATCH, only: ids });
}

/** Morning (default 9 AM IST) — reminders + today's checklist, then send. Idempotent. */
function dailyJob() {
  withLock_(function () { syncChecklist_(null); });
  withLock_(function () { queueMorningReminders_(); });
  withLock_(function () { queueDaily_(); });
  return flushQueue_({ max: MAIL_BATCH });   // the rest follows in batches (mailBatchJob)
}

/* ================================ DAILY EMAIL ================================ */

const DAILY_MAX = 10;   // tasks listed per block (oldest first); the rest is given as a number
const DAILY_SKIP = ['ID-46', 'ID-50'];   // directors: no daily email (decided 28 Dec 2026); new-task emails and manual reminders still reach them
function dailyMail_() { return getSetting_('DAILY_MAIL', 'off') === 'on'; }

function api_setDailyMail(token, on) {
  requireAdmin_(token);
  PropertiesService.getScriptProperties().setProperty('DAILY_MAIL', on ? 'on' : 'off');
  log_('App', 'MAIL_DAILY_SWITCH', '', on ? 'Daily task email ON' : 'Daily task email OFF');
  return { dailyMail: on ? 'on' : 'off' };   // nothing is sent now: the next morning run sends the first one
}

/** Everything that waits for each person today → { personId: { emp, cl: [], del: [], fms: [] } }, each item { task, due, extra }, oldest first. */
function dailyWork_() {
  const today = todayYmd_(), limit = addDays_(today, APP.DELEGATION_REMIND_DAYS), emps = {}, by = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  const add = function (empId, kind, item) {
    const id = String(emPersonId_(empId));   // ZV + ALCO record of one person → one email
    if (by[id] === undefined) {
      const act = personIds_(id).map(function (x) { return emps[x]; }).filter(function (e) { return e && isActive_(e); });
      const emp = act.filter(function (e) { return isEmail_(e.Email); })[0] || act[0];
      by[id] = emp ? { emp: emp, cl: [], del: [], fms: [] } : null;
    }
    if (by[id]) by[id][kind].push(item);
  };
  readAll_(SHEET.CL).forEach(function (c) {
    const due = String(c.DueDay || ymd_(c.Planned));
    if (c.Status === 'Pending' && due && due <= today) add(c.EmpID, 'cl', { task: c.Task, due: due, extra: FREQ_LABEL[String(c.Freq).toUpperCase()] || '' });
  });
  readAll_(SHEET.DEL).forEach(function (t) {
    const due = ymd_(t.PlannedDate);
    if (t.Status === 'Pending' && due && due <= limit) add(t.EmpID, 'del', { task: t.Task, due: due, extra: '' });
  });
  readAll_(SHEET.FMS).forEach(function (f) {
    if (f.Actual || !f.EmpID || !(f.Planned instanceof Date) || EM_FMS_ONLY.indexOf(String(f.Sys)) < 0) return;
    const due = ymd_(f.Planned);
    if (due <= today) add(f.EmpID, 'fms', { task: f.Step, due: due, extra: [EM_SYS_NAME[String(f.Sys)], String(f.Ref || '')].filter(Boolean).join(' · ') });
  });
  Object.keys(by).forEach(function (k) {
    if (!by[k]) { delete by[k]; return; }
    ['cl', 'del', 'fms'].forEach(function (x) { by[k][x].sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; }); });
  });
  return by;
}

/** Morning run: one DAILY row per person with something waiting. Not on a holiday or the person's weekly off; never twice on one day. */
function queueDaily_() {
  if (!dailyMail_()) return 0;
  const today = todayYmd_(), hol = holidaySet_();
  if (hol[today]) return 0;
  const work = dailyWork_(), had = {}, items = [], noEmail = [];
  readAll_(SHEET.QUEUE).forEach(function (q) { if (q.Kind === 'DAILY' && String(q.RefID) === today && q.Status !== 'Failed') had[emPersonId_(q.EmpID)] = 1; });
  Object.keys(work).forEach(function (id) {
    const emp = work[id].emp;
    if (DAILY_SKIP.indexOf(id) >= 0) return;
    if (!isWorkingDay_(today, hol, weekOffOf_(emp))) return;
    if (!isEmail_(emp.Email)) { noEmail.push(emp.Name); return; }
    if (!had[id]) items.push({ emp: emp, kind: 'DAILY', ref: today });
  });
  enqueue_(items);
  PropertiesService.getScriptProperties().setProperty('DAILY_LAST', JSON.stringify({ day: today, people: Object.keys(had).length + items.length, noEmail: noEmail }));
  if (items.length) log_('System', 'MAIL_DAILY', today, items.length + ' daily email(s)' + (noEmail.length ? ' · no email address: ' + noEmail.join(', ') : ''));
  return items.length;
}

/** items = [{ v: { emp, work } }] of one inbox (more than one only when an inbox is shared). */
function buildDailyEmail_(inbox, items, ctx, test) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;', today = ctx.today, MOD = { cl: 'Checklist', del: 'Delegation', fms: 'FMS' };
  const names = uniqNames_(items), shared = names.length > 1, who = shared ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
  const GROUPS = [
    { t: 'Overdue', c: '#C62828', f: function (x) { return x.due < today; } },
    { t: 'Due today', c: '#E65100', f: function (x) { return x.due === today; } },
    { t: 'Delegation due in the next ' + APP.DELEGATION_REMIND_DAYS + ' days', c: '#1565C0', f: function (x) { return x.due > today; } }];
  const count = function (f) { return items.reduce(function (n, it) { return n + ['cl', 'del', 'fms'].reduce(function (m, k) { return m + it.v.work[k].filter(f).length; }, 0); }, 0); };
  const nums = GROUPS.map(function (g) { return count(g.f); });
  const parts = [nums[0] ? nums[0] + ' overdue' : '', nums[1] ? nums[1] + ' due today' : '', nums[2] ? nums[2] + ' coming up' : ''].filter(Boolean);
  const subject = 'Your tasks for ' + fmtShortY_(today) + ': ' + parts.join(', ') + (shared ? ' — for ' + who : '');
  const intro = 'Here is everything waiting for you today. ' + (nums[0] ? 'Kindly start with the overdue tasks.' : 'Kindly complete the tasks on or before their dates.');
  const has = function (k) { return items.some(function (it) { return it.v.work[k].length; }); };
  const how = [has('cl') ? 'Checklist: mark each task as done on your task page.' : '', has('del') ? 'Delegation: send the proof to HR, who will mark the task as done.' : '', has('fms') ? 'FMS: complete the step in its own FMS app or sheet.' : ''].filter(Boolean);
  let text = 'Dear ' + who + ',\n\n' + intro + '\n', body = '';
  items.forEach(function (it) {
    const w = it.v.work, emp = it.v.emp;
    if (shared) { body += '<tr><td style="padding:22px 28px 0;' + F + 'font-size:16px;font-weight:700;color:#0D47A1">For ' + escHtml_(emp.Name) + '</td></tr>'; text += '\nFOR ' + emp.Name.toUpperCase() + '\n'; }
    GROUPS.forEach(function (g) {
      ['cl', 'del', 'fms'].forEach(function (k) {
        const list = w[k].filter(g.f);
        if (!list.length) return;
        const head = g.t + (g.f({ due: '9999' }) ? '' : ' · ' + MOD[k]), more = list.length - DAILY_MAX;
        body += '<tr><td style="padding:18px 28px 0"><div style="' + F + 'font-size:13px;font-weight:700;color:' + g.c + ';padding-bottom:6px">' + escHtml_(head) + ' (' + list.length + ')</div>' +
          '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E0E0E0;border-left:4px solid ' + g.c + ';border-radius:6px">' +
          list.slice(0, DAILY_MAX).map(function (x, i) {
            const line = i ? 'border-top:1px solid #EEEEEE;' : '';
            return '<tr><td style="padding:9px 14px;' + line + F + 'font-size:14px;line-height:1.45;color:#212121">' + escHtml_(truncate_(x.task, 180)) + (x.extra ? '<div style="font-size:12px;color:#757575;margin-top:2px">' + escHtml_(truncate_(x.extra, 90)) + '</div>' : '') +
              '</td><td align="right" style="padding:9px 14px;' + line + F + 'font-size:12.5px;color:#424242;white-space:nowrap;vertical-align:top">' + fmtShortY_(x.due) + (x.due === today ? '' : '<div style="font-size:12px;color:' + g.c + '">' + whenLabel_(x.due) + '</div>') + '</td></tr>';
          }).join('') +
          (more > 0 ? '<tr><td colspan="2" style="padding:9px 14px;border-top:1px solid #EEEEEE;' + F + 'font-size:12.5px;color:#757575">and ' + more + ' more' + (g.f({ due: '0' }) ? ' (the oldest ' + DAILY_MAX + ' are shown)' : '') + '</td></tr>' : '') + '</table></td></tr>';
        text += '\n' + head.toUpperCase() + ' (' + list.length + ')\n' + list.slice(0, DAILY_MAX).map(function (x) { return '- ' + truncate_(x.task, 180) + ' — ' + fmtShortY_(x.due) + (x.extra ? ' · ' + x.extra : ''); }).join('\n') + (more > 0 ? '\nand ' + more + ' more' : '') + '\n';
      });
    });
    const link = w.cl.length || w.del.length ? empLink_(emp.EmpID) : '';
    if (link) {
      body += '<tr><td style="padding:18px 28px 0"><a href="' + link + '" style="display:inline-block;background:#1976D2;color:#ffffff;text-decoration:none;' + F + 'font-size:14px;font-weight:600;padding:12px 24px;border-radius:4px">' + (shared ? escHtml_(emp.Name) + ': open my tasks' : 'Open my tasks') + '</a></td></tr>';
      text += '\nOpen my tasks: ' + link + '\n';
    }
  });
  const banner = test ? '<tr><td style="background:#FFF4E5;padding:10px 28px;' + F + 'font-size:12.5px;color:#663C00">🧪 <b>TEST</b> — this email was NOT sent to ' + escHtml_(who) + ' (' + escHtml_(inbox) + '). It was delivered only to ' + escHtml_(test.to) + '.</td></tr>' : '';
  const sign = ['PC Team - Shifa'].concat(has('del') ? ['Delegation: ' + MAIL_OWNER.del.name] : []);
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="620" cellspacing="0" cellpadding="0" style="max-width:620px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden">' + banner + emailHeader_('#1976D2', 'Your tasks for today') +
    '<tr><td style="padding:24px 28px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>' + escHtml_(who) + '</b>,</td></tr>' +
    '<tr><td style="padding:4px 28px 0;' + F + 'font-size:14px;line-height:1.6;color:#424242">' + intro + '<br><b>' + parts.join(' · ') + '</b></td></tr>' + body +
    '<tr><td style="padding:18px 28px 0;' + F + 'font-size:12.5px;line-height:1.7;color:#616161">' + how.join('<br>') + '</td></tr>' +
    '<tr><td style="padding:20px 28px 4px;' + F + 'font-size:14px;line-height:1.6;color:#424242">With regards,<br>' + sign.map(escHtml_).join('<br>') + '<br>' + escHtml_(APP.COMPANY) + '</td></tr>' +
    '<tr><td style="padding:14px 28px 22px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E">This email goes out every working morning when something is waiting. If something is not correct, simply reply to it.</td></tr></table></td></tr></table></body></html>';
  text += '\n' + how.join('\n') + '\n\nWith regards,\n' + sign.join('\n') + '\n' + APP.COMPANY;
  return { subject: subject, html: html, text: (test ? '[TEST — not sent to ' + inbox + ']\n\n' : '') + text, from: EM_MAIL_FROM };
}

/** Which delegation tasks are due for their 2-day reminder on `today` (pure rule, shared with the forecast). */
function reminderDue_(t, today) {
  if (t.Status !== 'Pending' || t.ReminderSentAt) return false;
  const due = ymd_(t.PlannedDate);
  if (!due) return false;
  const left = dayNum_(due) - dayNum_(today);
  if (left < 0 || left > APP.DELEGATION_REMIND_DAYS) return false;
  // Tasks added in the app with ≤ 2 days left already got the new-task email (it shows the date).
  // Tasks from the initial data load got NO email, so they always get the reminder.
  const leadDays = dayNum_(due) - dayNum_(ymd_(t.CreatedAt) || today);
  return !(leadDays <= APP.DELEGATION_REMIND_DAYS && t.CreatedBy !== 'Initial data' && t.CreatedBy !== 'Old system');   // loaded tasks never got a new-task email here
}

/** New-task emails (Delegation + Checklist: added, re-assigned, date changed). OFF = none of them; manual buttons still work. */
function autoMail_() { return getSetting_('AUTO_MAIL', 'on') === 'on'; }

function api_setAutoMail(token, on) {
  requireAdmin_(token);
  PropertiesService.getScriptProperties().setProperty('AUTO_MAIL', on ? 'on' : 'off');
  log_('App', 'AUTO_MAIL', '', on ? 'New-task emails ON' : 'New-task emails OFF');
  // Switched ON → reminders that are due now (0–2 days before the planned date) go straight away.
  let queued = 0, res = null;
  if (on) {
    withLock_(function () { queued = queueMorningReminders_(); });
    if (queued) res = flushQueue_();
  }
  return { autoMail: on ? 'on' : 'off', queued: queued, sent: res ? res.sent : 0, emails: res ? res.emails : 0 };
}

/**
 * Morning run: ONLY Delegation 2-day reminders, and only while automail is ON.
 * PC Checklist has no automatic emails (its reminders are sent with the buttons).
 * A task whose reminder could not go while automail was OFF still gets it when it is switched ON again
 * (as long as it is still 0–2 days before the planned date).
 */
function queueMorningReminders_() {
  if (!autoMail_() || dailyMail_()) return 0;   // the daily email lists the same tasks
  const today = todayYmd_();
  const now = new Date();
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  const items = [];
  readAll_(SHEET.DEL).forEach(function (t) {
    if (!reminderDue_(t, today)) return;
    const e = emps[String(t.EmpID)];
    if (!e || !isActive_(e)) return;
    items.push({ emp: e, kind: 'DEL_REMIND', ref: t.TaskID, payload: { due: ymd_(t.PlannedDate) } });
    updateObj_(SHEET.DEL, t._row, { ReminderSentAt: now });
  });
  enqueue_(items);
  if (items.length) log_('System', 'MORNING_QUEUE', '', items.length + ' reminder(s)');
  return items.length;
}

/** How many emails the morning run of `ymd` will send (for the Emails page). */
function forecastMorning_(ymd) {
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  let del = 0;
  if (autoMail_() && !dailyMail_()) readAll_(SHEET.DEL).forEach(function (t) {
    const e = emps[String(t.EmpID)];
    if (!e || !isActive_(e)) return;
    const copy = { Status: t.Status, ReminderSentAt: t.ReminderSentAt, PlannedDate: t.PlannedDate, CreatedAt: t.CreatedAt, CreatedBy: t.CreatedBy };
    if (reminderDue_(copy, ymd)) del++;
  });
  return { date: ymd, delegation: del, checklist: 0, total: del, autoMail: autoMail_() ? 'on' : 'off' };
}

/** PC Checklist "Send Reminders" (top button): one reminder per pending checklist item in `ids`. */
function api_sendChecklistReminders(token, ids) {
  requireAdmin_(token);
  const want = {};
  (ids || []).forEach(function (i) { want[String(i)] = 1; });
  if (!Object.keys(want).length) throw new Error('No checklist task selected.');
  const emps = {};
  getEmployees_().forEach(function (e) { emps[String(e.EmpID)] = e; });
  const items = [], skipped = [];
  readAll_(SHEET.CL).forEach(function (c) {
    if (!want[String(c['Task ID'])] || c.Status !== 'Pending') return;
    const e = emps[String(c.EmpID)];
    if (!e || !isActive_(e) || !isEmail_(e.Email)) { skipped.push(c.Name); return; }
    items.push({ emp: e, kind: 'CL_NUDGE', ref: c['Task ID'], payload: { due: String(c.DueDay) } });
  });
  if (!items.length) return { tasks: 0, sent: 0, skipped: skipped.length };
  withLock_(function () { enqueue_(items); });
  const res = flushQueue_();
  log_('App', 'CL_NUDGE', '', items.length + ' checklist reminder(s)');
  return { tasks: items.length, sent: res.sent, emails: res.emails, left: res.left, held: res.held, skipped: skipped.length };
}

/* ================================ VERIFY + SEND ================================ */

/** Active people per email (lower-case) — used to detect shared inboxes. */
function emailOwners_(emps) {
  const m = {};
  emps.forEach(function (e) { if (isActive_(e) && isEmail_(e.Email)) (m[String(e.Email).toLowerCase()] = m[String(e.Email).toLowerCase()] || []).push(e); });
  return m;
}

/** Email health of one employee: ok | missing | invalid | shared (with names). */
function emailHealth_(e, owners) {
  if (!String(e.Email || '').trim()) return { s: 'missing' };
  if (!isEmail_(e.Email)) return { s: 'invalid' };
  // the two IDs of one person (ZV + ALCO, EM_SAME_PERSON) are not "someone else" in the same inbox
  const others = (owners[String(e.Email).toLowerCase()] || []).filter(function (o) { return String(emPersonId_(o.EmpID)) !== String(emPersonId_(e.EmpID)); });
  if (others.length && String(e.EmailOK) !== 'Shared OK') return { s: 'shared', with: others.map(function (o) { return o.Name; }) };
  return { s: 'ok', shared: others.length ? others.map(function (o) { return o.Name; }) : null };
}

/** Checks one queued email against live data. Returns {send:true, emp, task, …} or {status, reason}. */
function verifyQueued_(q, ctx) {
  const emp = ctx.emps[String(q.EmpID)];
  if (!emp) return { status: 'Skipped', reason: 'Person no longer exists' };
  if (!isActive_(emp)) return { status: 'Skipped', reason: emp.Name + ' is inactive' };
  if (q.Kind === 'DAILY') {
    if (String(q.RefID) !== ctx.today) return { status: 'Skipped', reason: 'Daily email of an earlier day' };
    if (DAILY_SKIP.indexOf(String(emPersonId_(emp.EmpID))) >= 0) return { status: 'Skipped', reason: emp.Name + ' is left out of the daily email' };
    if (!isEmail_(emp.Email)) return { status: 'Skipped', reason: 'No valid email for ' + emp.Name };
    ctx.daily = ctx.daily || dailyWork_();
    const work = ctx.daily[String(emPersonId_(emp.EmpID))];
    if (!work) return { status: 'Skipped', reason: 'Nothing is waiting any more' };
    return { send: true, emp: emp, work: work, type: 'daily' };
  }
  const h = emailHealth_(emp, ctx.owners);
  if (h.s === 'missing') return { status: 'Held', reason: 'No email for ' + emp.Name + ' — add it in Employees' };
  if (h.s === 'invalid') return { status: 'Held', reason: 'Email "' + emp.Email + '" is not valid — fix it in Employees' };
  // A shared inbox is NOT held any more: its emails are combined into ONE email that names every person
  // with his / her own task(s), so nobody can mistake someone else's task for their own.
  const ref = String(q.RefID), today = ctx.today;
  if (/^DEL_/.test(q.Kind)) {
    const t = ctx.del[ref];
    if (!t) return { status: 'Skipped', reason: 'Task not found' };
    if (String(t.EmpID) !== String(emp.EmpID)) return { status: 'Skipped', reason: 'Task now belongs to someone else' };
    if (t.Status !== 'Pending') return { status: 'Skipped', reason: 'Task already ' + t.Status };
    if (q.Kind === 'DEL_REMIND') {
      const left = dayNum_(ymd_(t.PlannedDate)) - dayNum_(today);
      if (left < 0 || left > APP.DELEGATION_REMIND_DAYS) return { status: 'Skipped', reason: 'Planned date changed — reminder re-planned' };
    }
    return { send: true, emp: emp, task: t, type: 'del' };
  }
  if (q.Kind === 'CL_TODAY') {
    const c = ctx.cl[ref];
    if (!c) return { status: 'Skipped', reason: 'Checklist item not found' };
    if (String(c.EmpID) !== String(emp.EmpID)) return { status: 'Skipped', reason: 'Checklist item now belongs to someone else' };
    if (c.Status !== 'Pending') return { status: 'Skipped', reason: 'Already ' + c.Status };
    if (String(c.DueDay) !== today) return { status: 'Skipped', reason: 'Not due today any more' };
    return { send: true, emp: emp, task: c, type: 'cl' };
  }
  if (q.Kind === 'CL_NUDGE' || q.Kind === 'CL_MOVED') {   // manual reminder from the row button: any pending checklist item of this person
    const c = ctx.cl[ref];
    if (!c) return { status: 'Skipped', reason: 'Checklist item not found' };
    if (String(c.EmpID) !== String(emp.EmpID)) return { status: 'Skipped', reason: 'Checklist item now belongs to someone else' };
    if (c.Status !== 'Pending') return { status: 'Skipped', reason: 'Already ' + c.Status };
    return { send: true, emp: emp, task: c, type: 'cl' };
  }
  if (q.Kind === 'CL_ASSIGN' || q.Kind === 'CL_REVISE') {
    const s = ctx.sch[ref];
    if (!s || !schActive_(s)) return { status: 'Skipped', reason: 'Recurring task paused or deleted' };
    if (String(s.EmpID) !== String(emp.EmpID)) return { status: 'Skipped', reason: 'Recurring task now belongs to someone else' };
    return { send: true, emp: emp, task: s, type: 'sch' };
  }
  return { status: 'Skipped', reason: 'Unknown email type' };
}

function sendContext_() {
  const emps = {};
  const list = getEmployees_();
  list.forEach(function (e) { emps[String(e.EmpID)] = e; });
  const del = {}, cl = {}, sch = {}, open = {};
  readAll_(SHEET.DEL).forEach(function (t) { del[String(t.TaskID)] = t; if (t.Status === 'Pending') open[String(t.EmpID)] = (open[String(t.EmpID)] || 0) + 1; });
  const today = todayYmd_(), pendingRefs = {};
  const addRef = function (empId, ref) { (pendingRefs[String(empId)] = pendingRefs[String(empId)] || []).push(ref); };
  Object.keys(del).forEach(function (k) { if (del[k].Status === 'Pending') addRef(del[k].EmpID, 'del|' + k); });
  readAll_(SHEET.CL).forEach(function (c) { cl[String(c['Task ID'])] = c; if (c.Status === 'Pending' && String(c.DueDay) <= today) addRef(c.EmpID, 'cl|' + c['Task ID']); });
  readAll_(SHEET.SCH).forEach(function (s) { sch[String(s.ScheduleID)] = s; });
  return { emps: emps, owners: emailOwners_(list), del: del, cl: cl, sch: sch, open: open, pendingRefs: pendingRefs, today: today, hol: holidaySet_() };
}

/** opts.limit (tests) caps how many emails this run may send; opts.max = batch size, the rest stays queued for the next batch. */
function flushQueue_(opts) {
  opts = opts || {};
  const start = Date.now();
  // 1) claim queued rows under lock (so two runs never double-send)
  const claimed = withLock_(function () {
    const rows = readAll_(SHEET.QUEUE).filter(function (q) { return q.Status === 'Queued' && (!opts.only || opts.only.indexOf(String(q.QueueID)) >= 0); });
    rows.forEach(function (q) { updateObj_(SHEET.QUEUE, q._row, { Status: 'Sending' }); });
    return rows;
  });
  if (!claimed.length) return { sent: 0, left: 0, held: 0, skipped: 0 };
  claimed.sort(function (a, b) { return (KIND_PRIORITY[a.Kind] || 9) - (KIND_PRIORITY[b.Kind] || 9) || (a.CreatedAt > b.CreatedAt ? 1 : -1); });

  const ctx = sendContext_();
  const test = testMode_();   // TEST MODE: every email goes ONLY to the test inbox, never to employees
  const ccAdmin = !test && getSetting_('CC_ADMIN', 'no') === 'yes' && isEmail_(getSetting_('ADMIN_EMAIL', ''));
  let quota = Math.min(MailApp.getRemainingDailyQuota(), opts.limit === undefined ? 1e9 : opts.limit);
  const results = [];
  let sent = 0, emails = 0, left = 0, held = 0, skipped = 0, tried = 0;
  // 2) verify every row, then group by inbox: ONE email per inbox with all its tasks (10 tasks → 1 email);
  //    a shared inbox gets one email with each task under the name of its owner
  const units = [], unitOf = {};
  claimed.forEach(function (q) {
    const v = verifyQueued_(q, ctx);
    if (!v.send) {
      if (v.status === 'Held') held++; else skipped++;
      results.push({ row: q._row, patch: { Status: v.status, SentAt: new Date(), Error: v.reason } });
      return;
    }
    const inbox = String(v.emp.Email).trim().toLowerCase();
    const key = (v.type === 'daily' ? 'daily|' : '') + inbox;   // the daily email is always an email of its own
    if (!unitOf[key]) { unitOf[key] = { shared: (ctx.owners[inbox] || []).length > 1, daily: v.type === 'daily', inbox: inbox, items: [] }; units.push(unitOf[key]); }
    unitOf[key].items.push({ q: q, v: v });
  });
  const adminEmail = getSetting_('ADMIN_EMAIL', '');
  units.forEach(function (u) {
    const need = ccAdmin ? 2 : 1;
    if (opts.max && tried >= opts.max) {
      u.items.forEach(function (it) { left++; results.push({ row: it.q._row, patch: { Status: 'Queued', Error: '' } }); });
      return;
    }
    if (quota < need || Date.now() - start > 270000) {
      u.items.forEach(function (it) {
        left++;
        results.push({ row: it.q._row, patch: { Status: 'Queued', Error: quota < need ? 'Daily email limit reached — waiting, goes automatically' : 'Deferred (time limit)' } });
      });
      return;
    }
    tried++;
    try {
      let mail, label;
      if (u.daily) {
        mail = buildDailyEmail_(u.inbox, u.items, ctx, test);
        label = uniqNames_(u.items).join(', ') + ' <' + u.inbox + '>';
      } else if (u.shared || u.items.length > 1) {
        mail = buildDigestEmail_(u.inbox, u.items, ctx, test, u.shared);
        label = u.shared ? 'shared inbox <' + u.inbox + '> (' + uniqNames_(u.items).join(', ') + ')' : u.items[0].v.emp.Name + ' <' + u.items[0].v.emp.Email + '>';
      } else {
        mail = buildTaskEmail_(u.items[0].q, u.items[0].v, ctx, test);
        label = u.items[0].v.emp.Name + ' <' + u.items[0].v.emp.Email + '>';
      }
      const to = test ? test.to : u.inbox;
      const opt = { to: to, subject: (test ? '[TEST → ' + label + '] ' : '') + mail.subject, htmlBody: mail.html, body: mail.text, name: mail.from || APP.COMPANY + ' · PC Team' };
      opt.inlineImages = { zvlogo: logoBlob_() };   // company logo travels inside the email (cid:zvlogo)
      if (isEmail_(adminEmail)) opt.replyTo = adminEmail;
      if (ccAdmin) opt.cc = adminEmail;
      MailApp.sendEmail(opt);
      quota -= need; emails++;
      u.items.forEach(function (it) {
        sent++;
        results.push({ row: it.q._row, patch: { Status: 'Sent', SentAt: new Date(), To: u.inbox, Name: it.v.emp.Name,
          Error: (test ? 'TEST → only sent to ' + test.to : '') + (u.items.length > 1 || u.shared ? (test ? ' · ' : '') + 'one combined email' + (u.shared ? ' for shared inbox' : '') + ' (' + u.items.length + ' task' + (u.items.length > 1 ? 's' : '') + ')' : '') } });
      });
    } catch (err) {
      u.items.forEach(function (it) { results.push({ row: it.q._row, patch: { Status: 'Failed', SentAt: new Date(), Error: String(err && err.message || err).slice(0, 300) } }); });
    }
  });
  withLock_(function () { results.forEach(function (r) { updateObj_(SHEET.QUEUE, r.row, r.patch); }); });
  return { sent: sent, emails: emails, left: left, held: held, skipped: skipped };
}

function uniqNames_(items) {
  const seen = {}, out = [];
  items.forEach(function (it) { const n = it.v.emp.Name; if (!seen[n]) { seen[n] = 1; out.push(n); } });
  return out;
}

/** Puts this person's held emails back in the queue (called after their email is fixed / confirmed). */
function releaseHeld_(empId) {
  let n = 0;
  readAll_(SHEET.QUEUE).forEach(function (q) {
    if (q.Status === 'Held' && String(q.EmpID) === String(empId)) { updateObj_(SHEET.QUEUE, q._row, { Status: 'Queued', Error: '' }); n++; }
  });
  return n;
}

function trimQueue_() {
  const cutoff = addDays_(todayYmd_(), -90);
  withLock_(function () {
    const old = readAll_(SHEET.QUEUE).filter(function (q) { return ['Sent', 'Skipped', 'Failed'].indexOf(q.Status) >= 0 && ymd_(q.CreatedAt) < cutoff; });
    old.sort(function (a, b) { return b._row - a._row; }).forEach(function (q) { sh_(SHEET.QUEUE).deleteRow(q._row); });
    readAll_(SHEET.QUEUE).forEach(function (q) {
      if (q.Status === 'Sending' && q.CreatedAt instanceof Date && Date.now() - q.CreatedAt.getTime() > 3600000) updateObj_(SHEET.QUEUE, q._row, { Status: 'Queued' });
    });
  });
}

function api_flushNow(token) { requireAdmin_(token); return flushQueue_(); }

function api_runMorningNow(token) { requireAdmin_(token); return dailyJob(); }

function api_retryFailed(token) {
  requireAdmin_(token);
  withLock_(function () {
    readAll_(SHEET.QUEUE).forEach(function (q) { if (q.Status === 'Failed' || q.Status === 'Held') updateObj_(SHEET.QUEUE, q._row, { Status: 'Queued', Error: '' }); });
  });
  return flushQueue_();
}

/* ================================ TEST MODE ================================ */

/**
 * While TEST MODE is ON (the default after setup) no employee receives anything:
 * every email is delivered only to the test inbox, with the real recipient shown in the subject and a banner.
 */
function testMode_() {
  if (getSetting_('TEST_MODE', 'on') !== 'on') return null;
  let to = getSetting_('TEST_EMAIL', '') || getSetting_('ADMIN_EMAIL', '');
  if (!isEmail_(to)) { try { to = Session.getEffectiveUser().getEmail(); } catch (e) { to = ''; } }
  if (!isEmail_(to)) throw new Error('Test mode is on but no test email is set (Settings → Test email).');
  return { to: to };
}

/** Sends the real email this person would get for one of their pending tasks — only to the test inbox. */
function api_testEmail(token, empId, kind) {
  requireAdmin_(token);
  const to = (testMode_() || {}).to || getSetting_('TEST_EMAIL', '') || getSetting_('ADMIN_EMAIL', '');
  if (!isEmail_(to)) throw new Error('Set a Test email in Settings first.');
  const ctx = sendContext_();
  const emp = ctx.emps[String(empId)];
  if (!emp) throw new Error('Choose a person.');
  kind = kind || 'DEL_REMIND';
  if (kind === 'DAILY') {
    const work = dailyWork_()[String(emPersonId_(emp.EmpID))];
    if (!work) throw new Error(emp.Name + ' has nothing waiting today — no daily email would be sent.');
    const m = buildDailyEmail_(String(emp.Email).trim().toLowerCase(), [{ v: { emp: work.emp, work: work } }], ctx, { to: to });
    MailApp.sendEmail({ to: to, subject: '[TEST → ' + emp.Name + ' <' + emp.Email + '>] ' + m.subject, htmlBody: m.html, body: m.text, name: m.from, inlineImages: { zvlogo: logoBlob_() } });
    return { to: to, person: emp.Name, subject: m.subject, emailStatus: isEmail_(work.emp.Email) ? 'ok' : 'missing', quota: MailApp.getRemainingDailyQuota() };
  }
  // the sample is exactly what the morning / Send Reminders run would send: ONE email with all of the person's due tasks
  const type = kind === 'CL_TODAY' ? 'cl' : 'del', limit = addDays_(ctx.today, APP.DELEGATION_REMIND_DAYS);
  let tasks = type === 'cl'
    ? Object.keys(ctx.cl).map(function (k) { return ctx.cl[k]; }).filter(function (c) { return String(c.EmpID) === String(emp.EmpID) && c.Status === 'Pending' && String(c.DueDay) <= ctx.today; })
    : Object.keys(ctx.del).map(function (k) { return ctx.del[k]; }).filter(function (t) { return String(t.EmpID) === String(emp.EmpID) && t.Status === 'Pending' && ymd_(t.PlannedDate) <= limit; });
  if (!tasks.length) tasks = (type === 'cl'
    ? Object.keys(ctx.cl).map(function (k) { return ctx.cl[k]; }).filter(function (c) { return String(c.EmpID) === String(emp.EmpID) && c.Status === 'Pending'; })
    : Object.keys(ctx.del).map(function (k) { return ctx.del[k]; }).filter(function (t) { return String(t.EmpID) === String(emp.EmpID) && t.Status === 'Pending'; })).slice(0, 1);
  if (!tasks.length) throw new Error(emp.Name + ' has no pending ' + (type === 'cl' ? 'checklist' : 'delegation') + ' task to preview.');
  const nk = type === 'cl' ? 'CL_NUDGE' : 'DEL_NUDGE';
  const items = tasks.slice(0, 50).map(function (t) { return { q: { Kind: tasks.length > 1 ? nk : kind, EmpID: emp.EmpID, RefID: type === 'cl' ? t['Task ID'] : t.TaskID, Payload: '{}' }, v: { emp: emp, task: t, type: type } }; });
  const inbox = String(emp.Email).trim().toLowerCase();
  const mail = items.length > 1 ? buildDigestEmail_(inbox, items, ctx, { to: to }, false) : buildTaskEmail_(items[0].q, items[0].v, ctx, { to: to });
  MailApp.sendEmail({ to: to, subject: '[TEST → ' + emp.Name + ' <' + emp.Email + '>] ' + mail.subject, htmlBody: mail.html, body: mail.text, name: mail.from || APP.COMPANY + ' · PC Team', inlineImages: { zvlogo: logoBlob_() } });
  const h = emailHealth_(emp, ctx.owners);
  return { to: to, person: emp.Name, subject: mail.subject, emailStatus: h.s, quota: MailApp.getRemainingDailyQuota() };
}

/* ================================ TEMPLATE (one task per email) ================================ */

/**
 * Top of every email (Delegation + PC Checklist): the company logo on its own white patch (so it stays visible
 * even in dark-mode mail apps), the exact company name, the module line and the date, over a coloured stripe.
 * The logo is attached inline (cid:zvlogo, see Logo.gs) — it does not depend on any link or Drive file.
 */
function emailHeader_(color, line) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;';
  const w = 116, h = Math.round(LOGO_H * w / LOGO_W);   // image is 500 px wide -> 4x sharp on any screen
  return '<tr><td bgcolor="#ffffff" style="background:#ffffff;padding:18px 20px 16px;border-bottom:4px solid ' + color + '">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>' +
    '<td width="' + w + '" bgcolor="#ffffff" style="background:#ffffff;width:' + w + 'px;vertical-align:middle"><img src="cid:zvlogo" width="' + w + '" height="' + h + '" alt="' + escHtml_(APP.COMPANY) + '" style="display:block;border:0;outline:none;width:' + w + 'px;height:' + h + 'px"></td>' +
    '<td style="padding:0 0 0 14px;vertical-align:middle"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border-left:1px solid #E0E0E0;padding:4px 0 4px 14px">' +
    '<div style="' + F + 'font-size:18px;font-weight:700;letter-spacing:.2px;color:#1A1A1A;white-space:nowrap">' + escHtml_(APP.COMPANY) + '</div>' +
    '<div style="' + F + 'font-size:12.5px;font-weight:500;color:' + color + ';margin-top:3px">' + escHtml_(line) + '</div>' +
    '<div style="' + F + 'font-size:12px;color:#9E9E9E;margin-top:3px">' + Utilities.formatDate(new Date(), APP.TZ, 'EEEE, dd MMM yyyy') + '</div>' +
    '</td></tr></table></td></tr></table></td></tr>';
}

function escHtml_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}
function whenLabel_(due) {
  const left = dayNum_(due) - dayNum_(todayYmd_());
  if (left < 0) return Math.abs(left) + (left === -1 ? ' day' : ' days') + ' overdue';
  if (left === 0) return 'Due today';
  if (left === 1) return 'Due tomorrow';
  return left + ' days left';
}
function whenColor_(due) {
  const left = dayNum_(due) - dayNum_(todayYmd_());
  return left < 0 ? '#C62828' : left <= 1 ? '#E65100' : left <= 2 ? '#1565C0' : '#455A64';
}
function fmtLong_(ymd) { return ymd ? Utilities.formatDate(parseYmd_(ymd, '12:00'), APP.TZ, 'EEEE, dd MMMM yyyy') : ''; }
function fmtShortY_(ymd) { return ymd ? Utilities.formatDate(parseYmd_(ymd, '12:00'), APP.TZ, 'dd MMM yyyy') : ''; }
function truncate_(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/**
 * Builds the email for ONE queued item from LIVE data.
 * v = {emp, task, type: 'del'|'cl'|'sch'}; test = {to} | null
 */
/** Who an email is from: Delegation is handled by Novena, the checklists by Shifa. types = ['del', 'cl', ...] */
const MAIL_OWNER = { del: { name: 'Novena', role: 'Delegation' }, cl: { name: 'Shifa', role: 'Checklist' } };
function mailOwner_(types) {
  const del = types.some(function (t) { return t === 'del'; }), cl = types.some(function (t) { return t !== 'del'; });
  const o = [del ? MAIL_OWNER.del : null, cl ? MAIL_OWNER.cl : null].filter(Boolean);
  return {
    from: APP.COMPANY + ' · ' + o.map(function (x) { return x.name + ' (' + x.role + ')'; }).join(' & '),
    html: o.map(function (x) { return '<b>' + x.name + '</b> · ' + x.role; }).join('<br>'),
    text: o.map(function (x) { return x.name + ' · ' + x.role; }).join('\n'),
  };
}

function buildTaskEmail_(q, v, ctx, test) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;';
  const org = APP.COMPANY;
  const emp = v.emp, t = v.task;
  const p = (function () { try { return JSON.parse(q.Payload || '{}'); } catch (e) { return {}; } })();
  const name = emp.Name;
  const taskText = v.type === 'cl' ? t.Task : t.Task;
  const short = truncate_(taskText, 70);
  const due = v.type === 'del' ? ymd_(t.PlannedDate) : v.type === 'cl' ? String(t.DueDay) : '';
  const others = Math.max(0, (ctx.open[String(emp.EmpID)] || 0) - (v.type === 'del' ? 1 : 0));
  const link = empLink_(emp.EmpID);
  const who = mailOwner_([v.type]);

  let subject, label, color, intro, rows = [];
  const row = function (k, val) { rows.push([k, val]); };
  const pill = function (d) { return '<span style="display:inline-block;padding:2px 10px;border-radius:10px;background:' + whenColor_(d) + ';color:#fff;font-size:12px;font-weight:600">' + whenLabel_(d) + '</span>'; };
  switch (q.Kind) {
    case 'DEL_REMIND': {
      const left = dayNum_(due) - dayNum_(ctx.today);
      subject = 'Gentle reminder: "' + short + '" is ' + (left === 0 ? 'due today' : left === 1 ? 'due tomorrow' : 'due on ' + fmtShortY_(due));
      label = 'Reminder — task pending'; color = '#E65100';
      intro = 'This is a gentle reminder regarding the task below, which is still pending. We request you to kindly complete it on or before the planned date. Thank you for your support.';
      row('Planned date', '<b>' + fmtLong_(due) + '</b>'); row('Status', pill(due)); row('Assigned on', fmtShortY_(ymd_(t.CreatedAt)));
      break;
    }
    case 'DEL_NUDGE': {
      subject = 'Follow-up: "' + short + '" — ' + (due < ctx.today ? 'pending since ' + fmtShortY_(due) : 'planned ' + fmtShortY_(due));
      label = 'Follow-up'; color = due < ctx.today ? '#C62828' : '#1565C0';
      intro = 'We are following up on the task below, which is still pending. Kindly complete it at the earliest and send the proof to HR, who will mark it as done. If anything is blocking you, please reply to this email.';
      row('Planned date', '<b>' + fmtLong_(due) + '</b>'); row('Status', pill(due));
      break;
    }
    case 'DEL_ASSIGN':
      subject = 'New task assigned: "' + short + '" — planned ' + fmtShortY_(due);
      label = 'New task'; color = '#1976D2';
      intro = 'A new task has been assigned to you. Kindly plan it so that it is completed on or before the planned date.';
      row('Planned date', '<b>' + fmtLong_(due) + '</b>'); row('Time available', pill(due));
      break;
    case 'DEL_REVISE':
      subject = 'Planned date updated: "' + short + '" — now ' + fmtShortY_(due);
      label = 'Planned date revised'; color = '#6A1B9A';
      intro = 'Please note that the planned date of the task below has been revised.';
      row('New planned date', '<b>' + fmtLong_(due) + '</b>');
      if (p.oldDue) row('Previous date', '<span style="text-decoration:line-through;color:#9E9E9E">' + fmtShortY_(p.oldDue) + '</span>');
      if (p.reason) row('Reason', escHtml_(p.reason));
      break;
    case 'CL_TODAY':
      subject = 'Checklist task due today: "' + short + '" (' + fmtShortY_(due) + ')';
      label = 'Checklist — due today'; color = '#F57C00';
      intro = 'This is a gentle reminder that the checklist task below is due today. Kindly complete it and mark it as done before the end of the day.';
      row('Due', '<b>' + fmtLong_(due) + ', ' + clTime12_(t.Planned) + '</b>'); row('Frequency', escHtml_(FREQ_LABEL[String(t.Freq).toUpperCase()] || t.Freq || ''));
      break;
    case 'CL_NUDGE': {
      const left = dayNum_(due) - dayNum_(ctx.today);
      subject = 'Gentle reminder: checklist task "' + short + '" ' + (left < 0 ? 'pending since ' + fmtShortY_(due) : left === 0 ? 'is due today' : 'is due on ' + fmtShortY_(due));
      label = 'Checklist — reminder'; color = left < 0 ? '#C62828' : '#F57C00';
      intro = 'This is a gentle reminder regarding the checklist task below, which is still pending. Kindly complete it and mark it as done' + (left < 0 ? ' at the earliest.' : ' on or before the due date.') + ' Thank you for your support.';
      row('Due', '<b>' + fmtLong_(due) + '</b>'); row('Status', pill(due)); row('Frequency', escHtml_(FREQ_LABEL[String(t.Freq).toUpperCase()] || t.Freq || ''));
      break;
    }
    case 'CL_MOVED':
      subject = 'Checklist date updated: "' + short + '" — now ' + fmtShortY_(due);
      label = 'Checklist — date updated'; color = '#6A1B9A';
      intro = 'Please note the date of the checklist task below. Kindly complete it and mark it as done on or before this date.';
      row('Due', '<b>' + fmtLong_(due) + '</b>');
      if (p.oldDue) row('Previous date', '<span style="text-decoration:line-through;color:#9E9E9E">' + fmtShortY_(p.oldDue) + '</span>');
      break;
    case 'CL_REVISE': {
      const r = ruleOf_(t);
      subject = 'Checklist dates updated: "' + short + '" — ' + describeRule_(r);
      label = 'Recurring task — dates updated'; color = '#6A1B9A';
      intro = 'Please note that the dates of the recurring checklist task below have changed.';
      row('Repeats', escHtml_(describeRule_(r))); row('Next due dates', occurrences_(r, ctx.today, addDays_(ctx.today, 400), ctx.hol).slice(0, 3).map(fmtShortY_).join(', ') || '—');
      break;
    }
    case 'CL_ASSIGN': {
      const r = ruleOf_(t);
      const next = occurrences_(r, ctx.today, addDays_(ctx.today, 400), ctx.hol).slice(0, 3);
      subject = 'New checklist task: "' + short + '" — ' + describeRule_(r);
      label = 'New recurring checklist task'; color = '#F57C00';
      intro = 'A new recurring checklist task has been added for you.' + (dailyMail_() ? ' It is listed in your morning email on every due day.' : '');
      row('Repeats', escHtml_(describeRule_(r))); row('Next due dates', next.map(fmtShortY_).join(', ') || '—');
      break;
    }
  }

  const rowsHtml = rows.map(function (r) {
    return '<tr><td style="' + F + 'font-size:13px;color:#757575;padding:5px 16px 5px 0;white-space:nowrap;vertical-align:top">' + r[0] + '</td><td style="' + F + 'font-size:14px;color:#212121;padding:5px 0">' + r[1] + '</td></tr>';
  }).join('');
  const banner = test ? '<tr><td style="background:#FFF4E5;padding:10px 28px;' + F + 'font-size:12.5px;color:#663C00;border-bottom:1px solid #FFE0B2">🧪 <b>TEST MODE</b> — this email was NOT sent to ' + escHtml_(name) + ' (' + escHtml_(emp.Email) + '). It was delivered only to ' + escHtml_(test.to) + '.</td></tr>' : '';
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:6px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' + banner +
    emailHeader_(v.type === 'del' ? '#1976D2' : '#F57C00', (v.type === 'del' ? 'Delegation' : 'PC Checklist') + ' · ' + label) +
    '<tr><td style="padding:26px 28px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>' + escHtml_(name) + '</b>,</td></tr>' +
    '<tr><td style="padding:6px 28px 14px;' + F + 'font-size:14px;line-height:1.65;color:#424242">' + escHtml_(intro) + '</td></tr>' +
    '<tr><td style="padding:0 28px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E0E0E0;border-left:4px solid ' + color + ';border-radius:6px">' +
    '<tr><td style="padding:14px 18px 2px;' + F + 'font-size:11px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:' + color + '">' + escHtml_(label) + '</td></tr>' +
    '<tr><td style="padding:2px 18px 10px;' + F + 'font-size:16px;font-weight:500;line-height:1.5;color:#212121">' + escHtml_(taskText).replace(/\n/g, '<br>') + '</td></tr>' +
    '<tr><td style="padding:0 18px 14px"><table role="presentation" cellspacing="0" cellpadding="0">' + rowsHtml + '</table></td></tr></table></td></tr>' +
    (link ? '<tr><td align="center" style="padding:24px 28px 4px"><a href="' + link + '" style="display:inline-block;background:' + (v.type === 'del' ? '#1976D2' : '#F57C00') + ';color:#ffffff;text-decoration:none;' + F + 'font-size:14px;font-weight:600;letter-spacing:1px;text-transform:uppercase;padding:13px 26px;border-radius:4px">' + (v.type === 'del' ? 'Open my tasks' : 'Mark as done') + '</a>' +
      '<div style="' + F + 'font-size:12px;color:#9E9E9E;margin-top:10px">Opens your personal task page — ' + (v.type === 'del' ? 'Delegation tasks are marked done by HR: once it is finished, send the proof to HR.' : 'you can attach a screenshot / proof (optional).') + '</div></td></tr>' : '') +
    (others && v.type === 'del' ? '<tr><td style="padding:14px 28px 0;' + F + 'font-size:13px;color:#616161;text-align:center">You have ' + others + ' other pending task' + (others > 1 ? 's' : '') + ' — all are listed on your task page.</td></tr>' : '') +
    '<tr><td style="padding:24px 28px 4px;' + F + 'font-size:14px;color:#424242">With regards,<br>' + who.html + '<br>PC Team · ' + escHtml_(org) + '</td></tr>' +
    '<tr><td style="padding:16px 28px 22px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E;border-top:1px solid #EEEEEE">This email is about one task assigned to ' + escHtml_(name) + '. If it has reached you by mistake, please reply and let us know.</td></tr>' +
    '</table></td></tr></table></body></html>';

  let text = (test ? '[TEST MODE — not sent to ' + emp.Email + ']\n\n' : '') + 'Dear ' + name + ',\n\n' + intro + '\n\n' + label.toUpperCase() + '\n' + taskText + '\n';
  rows.forEach(function (r) { text += r[0] + ': ' + String(r[1]).replace(/<[^>]+>/g, '') + '\n'; });
  if (link) text += (v.type === 'del' ? '\nOpen my tasks: ' : '\nMark as done: ') + link + '\n';
  if (others && v.type === 'del') text += '\nYou have ' + others + ' other pending task(s) on your task page.\n';
  text += '\nWith regards,\n' + who.text + '\nPC Team · ' + org;
  return { subject: subject, html: html, text: text, from: who.from };
}

/** What one queued item is about (label, colour, due date) — used by the combined shared-inbox email. */
function itemInfo_(q, v, ctx) {
  const t = v.task;
  const due = v.type === 'del' ? ymd_(t.PlannedDate) : v.type === 'cl' ? String(t.DueDay) : '';
  const p = (function () { try { return JSON.parse(q.Payload || '{}'); } catch (e) { return {}; } })();
  const L = {
    DEL_REMIND: ['Reminder — due soon', '#E65100'], DEL_NUDGE: ['Follow-up', due && due < ctx.today ? '#C62828' : '#1565C0'],
    DEL_ASSIGN: ['New task', '#1976D2'], DEL_REVISE: ['Planned date revised', '#6A1B9A'],
    CL_TODAY: ['Checklist — due today', '#F57C00'], CL_NUDGE: ['Checklist — reminder', due && due < ctx.today ? '#C62828' : '#F57C00'],
    CL_ASSIGN: ['New recurring checklist task', '#F57C00'], CL_REVISE: ['Recurring task — dates updated', '#6A1B9A'], CL_MOVED: ['Checklist — date updated', '#6A1B9A'],
  }[q.Kind] || ['Task', '#455A64'];
  const extra = q.Kind === 'DEL_REVISE' && p.oldDue ? 'Previous date: ' + fmtShortY_(p.oldDue) + (p.reason ? ' · Reason: ' + p.reason : '') :
    q.Kind === 'CL_MOVED' && p.oldDue ? 'Previous date: ' + fmtShortY_(p.oldDue) :
    q.Kind === 'CL_ASSIGN' || q.Kind === 'CL_REVISE' ? 'Repeats: ' + describeRule_(ruleOf_(t)) : '';
  return { label: L[0], color: L[1], due: due, task: t.Task, extra: extra, module: v.type === 'del' ? 'Delegation' : 'PC Checklist' };
}

/**
 * ONE email per inbox per run, listing ALL of that person's tasks in this run (10 tasks → 1 email, never 10).
 * Own inbox → "Dear <name>" + the person's tasks. Shared inbox (several active people on one address) → every task
 * is listed UNDER THE NAME of the person it belongs to, so nobody can mistake someone else's task for their own.
 * Tasks are sorted by date (most urgent first) and grouped Delegation / PC Checklist, with a summary on top.
 */
function buildDigestEmail_(inbox, items, ctx, test, shared) {
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;';
  const org = APP.COMPANY;
  const names = uniqNames_(items);
  const andJoin = function (a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; };
  const all = items.map(function (it) { return { it: it, inf: itemInfo_(it.q, it.v, ctx) }; });
  const byDue = function (a, b) { return String(a.inf.due || '9999').localeCompare(String(b.inf.due || '9999')) || (a.inf.module < b.inf.module ? -1 : 1); };
  all.sort(byDue);
  const people = names.map(function (n) {
    const its = all.filter(function (x) { return x.it.v.emp.Name === n; });
    return { name: n, emp: its[0].it.v.emp, list: its };
  });
  const n = all.length;
  const isDel = all.every(function (x) { return x.it.v.type === 'del'; }), isCl = all.every(function (x) { return x.it.v.type !== 'del'; });
  const sender = mailOwner_(all.map(function (x) { return x.it.v.type; }));
  const brand = isCl ? '#F57C00' : '#1976D2', brandDark = isCl ? '#E65100' : '#0D47A1', brandLight = isCl ? '#FFF3E0' : '#E3F2FD';
  const today = ctx.today;
  const over = all.filter(function (x) { return x.inf.due && x.inf.due < today; }).length;
  const dueToday = all.filter(function (x) { return x.inf.due === today; }).length;
  const later = n - over - dueToday;
  const reminder = all.some(function (x) { return /REMIND|NUDGE|TODAY/.test(x.it.q.Kind); });
  const onlyNew = all.every(function (x) { return /ASSIGN/.test(x.it.q.Kind); });
  const plural = function (k, w) { return k + ' ' + w + (k === 1 ? '' : 's'); };

  const parts = [];
  if (over) parts.push(over + ' overdue');
  if (dueToday) parts.push(dueToday + ' due today');
  if (later) parts.push(later + ' upcoming');
  const subject = (onlyNew ? 'Task assignment: ' + plural(n, 'new task') : (reminder ? 'Gentle reminder: ' : 'Task update: ') + plural(n, reminder ? 'pending task' : 'task') +
    (parts.length ? ' (' + parts.join(', ') + ')' : '')) + (shared ? ' — for ' + andJoin(names) : '');

  const intro = onlyNew
    ? 'We hope you are doing well. The following ' + (n > 1 ? 'tasks have' : 'task has') + ' been assigned to you. We request you to kindly plan ' + (n > 1 ? 'them' : 'it') + ' so that ' + (n > 1 ? 'each is' : 'it is') + ' completed on or before the date mentioned.'
    : reminder
      ? 'We hope you are doing well. This is a gentle reminder regarding the following ' + (n > 1 ? plural(n, 'task') + ', which are' : 'task, which is') + ' still pending. We kindly request you to complete ' + (n > 1 ? 'them' : 'it') + (over || dueToday ? ' at the earliest' + (over ? ', starting with the overdue ' + (over > 1 ? 'ones' : 'one') : '') : ' on or before ' + (n > 1 ? 'their dates' : 'the date mentioned')) + (isDel ? ', and send the proof to HR, who will mark ' + (n > 1 ? 'them' : 'it') + ' as done.' : ', and mark ' + (n > 1 ? 'them' : 'it') + ' as done.')
      : 'We hope you are doing well. Please find below the latest update on your ' + (n > 1 ? 'tasks' : 'task') + '.';
  const sharedNote = shared ? ' As this email address is shared, each task is listed under the name of the person responsible — kindly act only on the tasks under your own name.' : '';

  const pill = function (d) { return d ? '<span style="' + F + 'display:inline-block;padding:2px 9px;border-radius:10px;background:' + whenColor_(d) + ';color:#fff;font-size:11.5px;font-weight:600;white-space:nowrap">' + whenLabel_(d) + '</span>' : ''; };
  const chip = function (num, label, bg, fg) { return num ? '<td style="padding:0 6px 0 0"><table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="background:' + bg + ';border-radius:6px;padding:8px 14px;' + F + 'font-size:13px;color:' + fg + '"><b style="font-size:18px">' + num + '</b>&nbsp; ' + label + '</td></tr></table></td>' : ''; };
  const summary = n > 1 ? '<tr><td style="padding:6px 28px 4px"><table role="presentation" cellspacing="0" cellpadding="0"><tr>' +
    chip(over, 'overdue', '#FDECEA', '#C62828') + chip(dueToday, 'due today', '#FFF3E0', '#E65100') + chip(later, onlyNew ? 'to plan' : 'upcoming', '#E3F2FD', '#0D47A1') +
    '</tr></table></td></tr>' : '';

  const sameLabel = all.every(function (x) { return x.inf.label === all[0].inf.label; });   // one kind only → no repeated label on every row
  const row = function (x, i) {
    const inf = x.inf;
    const freq = x.it.v.type === 'cl' ? (FREQ_LABEL[String(x.it.v.task.Freq).toUpperCase()] || '') : '';
    return '<tr><td style="padding:12px 14px;border-top:' + (i ? '1px solid #EEEEEE' : '0') + ';border-left:4px solid ' + inf.color + ';vertical-align:top">' +
      (sameLabel && (isDel || isCl) ? '' : '<div style="' + F + 'font-size:10.5px;font-weight:700;letter-spacing:.7px;text-transform:uppercase;color:' + inf.color + ';margin-bottom:3px">' + escHtml_(inf.label) + (isDel || isCl ? '' : ' · ' + inf.module) + '</div>') +
      '<div style="' + F + 'font-size:14.5px;font-weight:500;line-height:1.5;color:#212121">' + escHtml_(inf.task).replace(/\n/g, '<br>') + '</div>' +
      (inf.extra || freq ? '<div style="' + F + 'font-size:12.5px;color:#757575;margin-top:3px">' + escHtml_([freq, inf.extra].filter(String).join(' · ')) + '</div>' : '') +
      '</td><td style="padding:12px 14px;border-top:' + (i ? '1px solid #EEEEEE' : '0') + ';vertical-align:top;text-align:right;white-space:nowrap">' +
      (inf.due ? '<div style="' + F + 'font-size:13px;font-weight:600;color:#212121">' + fmtShortY_(inf.due) + '</div><div style="margin-top:4px">' + pill(inf.due) + '</div>' : '') +
      '</td></tr>';
  };
  const table = function (list) { return '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #E0E0E0;border-radius:6px;border-collapse:separate;overflow:hidden">' + list.map(row).join('') + '</table>'; };
  const button = function (emp, label) {
    const link = empLink_(emp.EmpID);
    return link ? '<table role="presentation" cellspacing="0" cellpadding="0" style="margin:16px 0 0"><tr><td style="background:' + brand + ';border-radius:4px"><a href="' + link + '" style="display:inline-block;padding:12px 24px;' + F + 'font-size:13.5px;font-weight:600;letter-spacing:.6px;color:#ffffff;text-decoration:none">' + escHtml_(label) + '</a></td></tr></table>' : '';
  };
  const otherNote = function (emp, list) {
    const inMail = {}; list.forEach(function (x) { inMail[x.it.v.type + '|' + x.it.q.RefID] = 1; });
    const id = String(emp.EmpID);
    const k = (ctx.pendingRefs[id] || []).filter(function (r) { return !inMail[r]; }).length;
    return k ? '<div style="' + F + 'font-size:12.5px;color:#757575;margin-top:10px">You also have ' + plural(k, 'other pending task') + ' — all are on your task page.</div>' : '';
  };

  const body = shared
    ? people.map(function (p) {
      return '<tr><td style="padding:20px 28px 0">' +
        '<div style="' + F + 'font-size:15px;font-weight:700;color:' + brandDark + ';border-bottom:2px solid ' + brandLight + ';padding-bottom:6px;margin-bottom:10px">For ' + escHtml_(p.name) + ' <span style="font-weight:400;color:#757575;font-size:13px">· ' + plural(p.list.length, 'task') + '</span></div>' +
        table(p.list) + button(p.emp, p.name + ' — open my tasks') + otherNote(p.emp, p.list) + '</td></tr>';
    }).join('')
    : '<tr><td style="padding:16px 28px 0">' + table(all) + button(people[0].emp, reminder && !isDel ? 'Open my tasks · mark as done' : 'Open my tasks') +
      '<div style="' + F + 'font-size:12px;color:#9E9E9E;margin-top:8px">Opens your personal task page — ' + (isDel ? 'Delegation tasks are marked done by HR: once a task is finished, send the proof to HR.' : isCl ? 'mark each task as done there (attaching proof is optional).' : 'mark checklist tasks as done there (proof optional); Delegation tasks are marked done by HR once you send the proof.') + '</div>' + otherNote(people[0].emp, all) + '</td></tr>';

  const who = shared ? andJoin(names) : names[0];
  const banner = test ? '<tr><td style="background:#FFF4E5;padding:10px 28px;' + F + 'font-size:12.5px;color:#663C00;border-bottom:1px solid #FFE0B2">🧪 <b>TEST MODE</b> — this email was NOT sent to ' + escHtml_(shared ? 'the shared inbox' : who) + ' (' + escHtml_(inbox) + '). It was delivered only to ' + escHtml_(test.to) + '.</td></tr>' : '';
  const moduleName = isDel ? 'Delegation' : isCl ? 'PC Checklist' : 'Tasks';
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="620" cellspacing="0" cellpadding="0" style="max-width:620px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' + banner +
    emailHeader_(brand, moduleName + ' · ' + (onlyNew ? 'New tasks' : reminder ? 'Task reminder' : 'Task update')) +
    '<tr><td style="padding:26px 28px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>' + escHtml_(who) + '</b>,</td></tr>' +
    '<tr><td style="padding:6px 28px 10px;' + F + 'font-size:14px;line-height:1.7;color:#424242">' + escHtml_(intro + sharedNote) + '</td></tr>' +
    summary + body +
    '<tr><td style="padding:26px 28px 4px;' + F + 'font-size:14px;line-height:1.6;color:#424242">Thank you for your cooperation and continued support.<br><br>Warm regards,<br>' + sender.html + '<br><span style="color:#757575">PC Team · ' + escHtml_(org) + '</span></td></tr>' +
    '<tr><td style="padding:16px 28px 22px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E;border-top:1px solid #EEEEEE;margin-top:14px">' +
    (shared ? 'This inbox (' + escHtml_(inbox) + ') is used by ' + escHtml_(andJoin(names)) + '. ' : 'This email lists only the tasks assigned to ' + escHtml_(who) + '. ') +
    'If something here is not correct, or has reached you by mistake, simply reply to this email and we will fix it.</td></tr>' +
    '</table></td></tr></table></body></html>';

  let text = (test ? '[TEST MODE — not sent to ' + inbox + ']\n\n' : '') + 'Dear ' + who + ',\n\n' + intro + sharedNote + '\n';
  if (n > 1 && parts.length) text += '\nSummary: ' + parts.join(' · ') + '\n';
  const line = function (x) { return '- ' + (isDel || isCl ? '' : '[' + x.inf.module + '] ') + x.inf.task.replace(/\s+/g, ' ') + (x.inf.due ? ' — ' + fmtShortY_(x.inf.due) + ' (' + whenLabel_(x.inf.due) + ')' : '') + (x.inf.extra ? ' · ' + x.inf.extra : '') + '\n'; };
  people.forEach(function (p) {
    if (shared) text += '\nFOR ' + p.name.toUpperCase() + '\n'; else text += '\n';
    p.list.forEach(function (x) { text += line(x); });
    const link = empLink_(p.emp.EmpID);
    if (link) text += (shared ? '  Open my tasks: ' : isDel ? '\nOpen my tasks: ' : '\nOpen my tasks / mark as done: ') + link + '\n';
  });
  text += '\nThank you for your cooperation and continued support.\n\nWarm regards,\n' + sender.text + '\nPC Team · ' + org;
  return { subject: subject, html: html, text: text, from: sender.from };
}

/** Planned time of a checklist item, 12-hour (Office 11:30 PM, Factory 10:59 PM). */
function clTime12_(d) {
  const hm = d instanceof Date ? Utilities.formatDate(d, APP.TZ, 'HH:mm') : APP.CHECKLIST_DUE_TIME;
  const h = Number(hm.slice(0, 2));
  return ((h % 12) || 12) + ':' + hm.slice(3, 5) + (h < 12 ? ' AM' : ' PM');
}
