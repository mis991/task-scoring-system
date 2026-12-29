/**
 * ZV Task Hub — Delegation + PC Checklist automation
 * --------------------------------------------------
 * Runs as a Google Apps Script bound to ONE Google Sheet (the database),
 * owned and deployed by pc.zvsteels@gmail.com, so every email goes out
 * from that account.
 *
 * Files:
 *   Code.gs        config, schema, sheet helpers, router, setup, auth
 *   Delegation.gs  delegation tasks (add / done / revise / reopen / cancel)
 *   Checklist.gs   recurring checklist schedules + daily occurrences
 *   Mailer.gs      email queue, reminder rules, HTML email templates, jobs
 *   Employee.gs    employee self-service page API (secure link, no login) → EmployeePage.html
 *   SeedData.gs    all employees / tasks / holidays, entered once (copied from the old checklist)
 *   Seed.gs        loads SeedData once on the first setup — no sheet connection after that
 */

const APP = {
  NAME: 'ZV Task Hub',
  ORG: 'ZV Steels Pvt. Ltd.',
  COMPANY: 'ZV Steels Pvt. Ltd.',   // exact legal name — used in every email header / signature
  TZ: 'Asia/Kolkata',
  VERSION: '1.0.0',
  CHECKLIST_DUE_TIME: '23:30',   // same as old checklist "Planned" time
  CHECKLIST_HORIZON_DAYS: 7,     // occurrences generated ahead of today
  DELEGATION_REMIND_DAYS: 2,     // reminder N calendar days before due
  MAX_PROOF_MB: 10,
};

const SHEET = {
  EMP: 'Employees',
  DEL: 'Delegation',
  MASTER: 'Master',              // scoring-compatible view (same columns as old "Delegation Sheet v7 → Master")
  SCH: 'ChecklistSchedules',
  CL: 'Checklist',               // first 9 columns = same as old "Checklist Data → Master"
  HOL: 'Holidays',
  QUEUE: 'EmailQueue',
  LOG: 'ActivityLog',
  ADJ: 'EmAdjust',
  FMS: 'FmsSteps',               // steps of the FMS Google Sheets (D2C, Hiring, Firing), read by Fms.gs — never typed into
  COMMIT: 'EmCommit',            // EM Score commitment of one person for one week (Old vs New tab)
  SCOREMAIL: 'ScoreEmails',      // log of every "Send Score Email" (EM Score → person)
};

/** Column order of every table. NEVER reorder existing columns after go-live — only append. */
const COLS = {
  Employees: ['EmpID', 'Name', 'DelegationName', 'ChecklistName', 'Email', 'Phone', 'Department', 'Location', 'Active', 'CreatedAt', 'UpdatedAt',
    'EmailOK',    // "Shared OK" = admin confirmed this person really uses an inbox shared with someone else
    'AlsoIn',     // 'ZV' / 'Alco' = also works for the other company (shown under both in Employees); '' = only the company of Location
    'InHRList'],  // 'No' = not in HR's department list (shown in its own group so HR can decide); '' = listed
  Delegation: ['TaskID', 'EmpID', 'Name', 'DelegationName', 'Phone', 'Email', 'Task', 'PlannedDate', 'Status',
    'RevisionNo', 'RootTaskID', 'ParentTaskID', 'RevisionReason', 'CreatedAt', 'CreatedBy',
    'ReminderSentAt', 'CompletedAt', 'CompletedBy', 'OnTime', 'DelayDays', 'ProofURL', 'Remarks',
    'DeletedAt', 'DeletedReason', 'PrevStatus',   // delete = Status "Cancelled" + who/why; PrevStatus lets Restore put it back
    'OldName', 'FirstDate', 'Revision1', 'Revision2', 'TotalRevisions',   // tasks from the old Delegation app: its own cells, exactly as they were
    'HeldAt', 'HoldReason'],   // On Hold: when and why (HR) — a held task is out of the EM Score and gets no emails until resumed
  ChecklistSchedules: ['ScheduleID', 'EmpID', 'Name', 'Email', 'Department', 'Task', 'Freq', 'Weekdays', 'MonthDay',
    'StartDate', 'EndDate', 'Active', 'CreatedAt', 'UpdatedAt', 'Notes',
    'FixedDates', 'FixedUntil',   // exact old-system dates (csv yyyy-MM-dd) used until FixedUntil; the rule takes over after it
    'DueTime'],   // HH:mm of each occurrence (old sheets: Office 23:30, Factory 22:59). Set = the fixed dates are EXACT (never moved for a Sunday)
  Checklist: ['Task ID', 'Name', 'Email of Person Accountable', 'Department', 'Task', 'Freq', 'Planned', 'Actual', 'Status',
    'ScheduleID', 'EmpID', 'DueDay', 'OnTime', 'DelayDays', 'CompletedBy', 'ProofURL', 'Remarks', 'ReminderSentAt', 'CreatedAt',
    'MovedFrom',                               // original due day when one occurrence was moved by Edit (so the rule does not re-create it)
    'DeletedAt', 'DeletedReason', 'PrevStatus',
    'ProofChoice'],                            // employee's answer when marking done: 'Yes' (proof attached) / 'No' (done without proof) — 15 Dec 2026
  Holidays: ['Date', 'Name'],
  EmailQueue: ['QueueID', 'EmpID', 'To', 'Name', 'Kind', 'RefID', 'Payload', 'CreatedAt', 'Status', 'SentAt', 'Error'],
  ActivityLog: ['At', 'Actor', 'Action', 'RefID', 'Details'],
  // EM Score manual corrections: extra (+/−) task counts of one person, one system, on one date — every view that contains the date uses it
  EmAdjust: ['AdjID', 'EmpID', 'Name', 'Sys', 'Date', 'dAssigned', 'dCompleted', 'dOnTime', 'Reason', 'CreatedAt', 'CreatedBy', 'Status'],
  // one line per step of each FMS row: Planned = date used for the score (after the D2C Sunday/holiday move), SheetPlanned = as in the sheet
  FmsSteps: ['Key', 'Sys', 'EmpID', 'Doer', 'Ref', 'StepNo', 'Step', 'SheetPlanned', 'Planned', 'Actual', 'Note'],
  // the EM Score a person commits to reach in one week (Week = its Monday, yyyy-MM-dd; Target −100 … 0) — one row per person and week
  EmCommit: ['EmpID', 'Name', 'Week', 'Target', 'Note', 'CreatedAt', 'CreatedBy', 'UpdatedAt'],
  ScoreEmails: ['SentAt', 'EmpID', 'Name', 'Email', 'Period', 'PeriodFrom', 'PeriodTo', 'Final', 'SentBy', 'Status', 'Error'],
};

/** Display formats for date columns. */
const DATE_FMT = {
  Employees: { CreatedAt: 'dd/MM/yyyy HH:mm:ss', UpdatedAt: 'dd/MM/yyyy HH:mm:ss' },
  Delegation: { PlannedDate: 'dd/MM/yyyy', FirstDate: 'dd/MM/yyyy', Revision1: 'dd/MM/yyyy', Revision2: 'dd/MM/yyyy', CreatedAt: 'dd/MM/yyyy HH:mm:ss', ReminderSentAt: 'dd/MM/yyyy HH:mm:ss', CompletedAt: 'dd/MM/yyyy HH:mm:ss', DeletedAt: 'dd/MM/yyyy HH:mm:ss' },
  ChecklistSchedules: { StartDate: 'dd/MM/yyyy', EndDate: 'dd/MM/yyyy', CreatedAt: 'dd/MM/yyyy HH:mm:ss', UpdatedAt: 'dd/MM/yyyy HH:mm:ss' },
  Checklist: { Planned: 'dd/MM/yyyy HH:mm:ss', Actual: 'dd/MM/yyyy HH:mm:ss', ReminderSentAt: 'dd/MM/yyyy HH:mm:ss', CreatedAt: 'dd/MM/yyyy HH:mm:ss', DeletedAt: 'dd/MM/yyyy HH:mm:ss' },
  Holidays: { Date: 'dd/MM/yyyy' },
  EmailQueue: { CreatedAt: 'dd/MM/yyyy HH:mm:ss', SentAt: 'dd/MM/yyyy HH:mm:ss' },
  ActivityLog: { At: 'dd/MM/yyyy HH:mm:ss' },
  EmAdjust: { CreatedAt: 'dd/MM/yyyy HH:mm:ss' },
  FmsSteps: { SheetPlanned: 'dd/MM/yyyy HH:mm:ss', Planned: 'dd/MM/yyyy HH:mm:ss', Actual: 'dd/MM/yyyy HH:mm:ss' },
  EmCommit: { CreatedAt: 'dd/MM/yyyy HH:mm:ss', UpdatedAt: 'dd/MM/yyyy HH:mm:ss' },
  ScoreEmails: { SentAt: 'dd/MM/yyyy HH:mm:ss' },
};

/** Columns forced to plain text (so phone numbers / IDs / task text never get auto-converted). */
const TEXT_COLS = {
  Employees: ['EmpID', 'Name', 'DelegationName', 'ChecklistName', 'Email', 'Phone', 'Department', 'Location', 'EmailOK', 'AlsoIn', 'InHRList'],
  Delegation: ['TaskID', 'EmpID', 'Name', 'DelegationName', 'Phone', 'Email', 'Task', 'Status', 'RootTaskID', 'ParentTaskID', 'RevisionReason', 'CreatedBy', 'CompletedBy', 'OnTime', 'ProofURL', 'Remarks', 'DeletedReason', 'PrevStatus', 'OldName', 'TotalRevisions'],
  ChecklistSchedules: ['ScheduleID', 'EmpID', 'Name', 'Email', 'Department', 'Task', 'Freq', 'Weekdays', 'MonthDay', 'Notes', 'FixedDates', 'FixedUntil', 'DueTime'],
  Checklist: ['Name', 'Email of Person Accountable', 'Department', 'Task', 'Freq', 'Status', 'ScheduleID', 'EmpID', 'DueDay', 'OnTime', 'CompletedBy', 'ProofURL', 'Remarks', 'MovedFrom', 'DeletedReason', 'PrevStatus'],
  Holidays: ['Name'],
  EmailQueue: ['QueueID', 'EmpID', 'To', 'Name', 'Kind', 'RefID', 'Payload', 'Status', 'Error'],
  ActivityLog: ['Actor', 'Action', 'RefID', 'Details'],
  EmAdjust: ['AdjID', 'EmpID', 'Name', 'Sys', 'Date', 'Reason', 'CreatedBy', 'Status'],
  FmsSteps: ['Key', 'Sys', 'EmpID', 'Doer', 'Ref', 'Step', 'Note'],
  EmCommit: ['EmpID', 'Name', 'Week', 'Note', 'CreatedBy'],
  ScoreEmails: ['EmpID', 'Name', 'Email', 'Period', 'PeriodFrom', 'PeriodTo', 'SentBy', 'Status', 'Error'],
};

/* =========================================================================
 * ROUTER
 * ========================================================================= */

function doGet(e) {
  const p = (e && e.parameter) || {};
  rememberWebAppUrl_();
  if (p.u && p.k) {
    const t = HtmlService.createTemplateFromFile('EmployeePage');
    t.empId = String(p.u);
    t.key = String(p.k);
    return finishHtml_(t.evaluate(), 'My Tasks · ' + APP.ORG);
  }
  return finishHtml_(HtmlService.createTemplateFromFile('Index').evaluate(), APP.NAME);
}

function finishHtml_(out, title) {
  return out.setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1');
}

function include_(file) {
  return HtmlService.createHtmlOutputFromFile(file).getContent();
}

function rememberWebAppUrl_() {
  try {
    const url = ScriptApp.getService().getUrl();
    if (url && /\/exec$/.test(url)) {
      const props = PropertiesService.getScriptProperties();
      if (props.getProperty('WEBAPP_URL') !== url) props.setProperty('WEBAPP_URL', url);
    }
  } catch (err) { /* ignore */ }
}

function webAppUrl_() {
  const p = PropertiesService.getScriptProperties().getProperty('WEBAPP_URL');
  if (p) return p;
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/* =========================================================================
 * SHEET MENU + SETUP
 * ========================================================================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('⚙️ Task Hub')
    .addItem('1. Setup / repair database', 'setup')
    .addItem('2. Install automation triggers', 'installTriggers')
    .addSeparator()
    .addItem('Run morning reminders now', 'dailyJob')
    .addItem('Send queued emails now', 'queueJob')
    .addItem('Generate checklist occurrences now', 'nightlyJob')
    .addSeparator()
    .addItem('Show web app link', 'showWebAppLink')
    .addToUi();
}

/** Creates / repairs every sheet, formats, properties and triggers. Safe to run many times. */
function setup() {
  const ss = SpreadsheetApp.getActive();
  ss.setSpreadsheetTimeZone(APP.TZ);

  Object.keys(COLS).forEach(function (name) { ensureSheet_(ss, name); });
  ensureMasterView_(ss);

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
  if (!props.getProperty('CL_SEQ')) props.setProperty('CL_SEQ', String(maxChecklistId_()));
  if (!props.getProperty('SCH_SEQ')) props.setProperty('SCH_SEQ', '0');
  ensureProofFolder_();

  installTriggers();
  const seeded = seedIfEmpty_();   // first setup only: loads all employees, tasks & holidays once
  nightlyJob();

  const sheet1 = ss.getSheetByName('Sheet1');
  if (sheet1 && ss.getSheets().length > 1 && sheet1.getLastRow() === 0) ss.deleteSheet(sheet1);

  const msg = 'Database ready ✅\n\n' +
    '🧪 TEST MODE is ON: no employee gets any email — everything goes only to ' + getSettings_().TEST_EMAIL + '. Turn it off in the app (⚙ → Settings) when you go live.\n\n' +
    (seeded ? 'Loaded once: ' + seeded.employees + ' people · ' + seeded.checklistTasks + ' checklist tasks · ' + seeded.delegationTasks + ' delegation tasks · ' + seeded.holidays + ' holidays · old history up to ' + seeded.asOf + '.\n\n' +
      (seeded.gapDays > 1 ? '⚠ The old-system history is ' + seeded.gapDays + ' days old. For exact EM scores, refresh it first (README → "Refresh the data") and set up again on a NEW sheet.\n\n' : '') : '') +
    'Next: Deploy → New deployment → Web app\n  • Execute as: Me (pc.zvsteels@gmail.com)\n  • Who has access: Anyone';
  try { SpreadsheetApp.getUi().alert(APP.NAME, msg, SpreadsheetApp.getUi().ButtonSet.OK); } catch (e) { Logger.log(msg); }
}

function ensureSheet_(ss, name) {
  const cols = COLS[name];
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  if (header.join('') === '') {
    sh.getRange(1, 1, 1, cols.length).setValues([cols]);
  } else {
    // verify existing columns, append any new ones (never reorder)
    cols.forEach(function (c, i) {
      if (i < header.length && header[i] !== c && header[i] !== '') {
        throw new Error('Sheet "' + name + '" column ' + (i + 1) + ' is "' + header[i] + '" but should be "' + c + '". Do not reorder columns.');
      }
      if (i >= header.length || header[i] === '') sh.getRange(1, i + 1).setValue(c);
    });
  }
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, cols.length).setFontWeight('bold').setBackground('#1E293B').setFontColor('#FFFFFF');
  const maxRows = sh.getMaxRows();
  (TEXT_COLS[name] || []).forEach(function (c) {
    sh.getRange(2, cols.indexOf(c) + 1, maxRows - 1, 1).setNumberFormat('@');
  });
  const fmts = DATE_FMT[name] || {};
  Object.keys(fmts).forEach(function (c) {
    sh.getRange(2, cols.indexOf(c) + 1, maxRows - 1, 1).setNumberFormat(fmts[c]);
  });
  return sh;
}

/**
 * "Master" = live view of the Delegation table in EXACTLY the old layout:
 *   Task ID | Name ("Name - Phone") | Task | First Date | Revision 1 | Revision 2 | Latest Revision | Total Revisions | Status
 * The existing "Delegation Score" sheet just needs its IMPORTRANGE pointed here.
 */
function ensureMasterView_(ss) {
  let sh = ss.getSheetByName(SHEET.MASTER);
  if (!sh) sh = ss.insertSheet(SHEET.MASTER);
  const c = function (col) { return 'Delegation!' + colLetter_(COLS.Delegation.indexOf(col) + 1); };
  const rng = function (col) { return c(col) + '2:' + colLetter_(COLS.Delegation.indexOf(col) + 1); };
  const id = rng('TaskID');
  const formula = '=ARRAYFORMULA(IF(LEN(' + id + ')=0,,{' +
    id + ',' +
    rng('DelegationName') + '&IF(LEN(' + rng('Phone') + '),"' + ' - ' + '"&' + rng('Phone') + ',""),' +
    rng('Task') + ',' +
    rng('PlannedDate') + ',' +
    'IF(LEN(' + id + '),""),' +
    'IF(LEN(' + id + '),""),' +
    rng('PlannedDate') + ',' +
    rng('RevisionNo') + ',' +
    rng('Status') + '}))';
  sh.clear();
  sh.getRange(1, 1, 1, 9).setValues([['Task ID', 'Name', 'Task', 'First Date', 'Revision 1', 'Revision 2', 'Latest Revision', 'Total Revisions', 'Status']])
    .setFontWeight('bold').setBackground('#1E293B').setFontColor('#FFFFFF');
  sh.getRange('A2').setFormula(formula);
  sh.getRange('D2:D').setNumberFormat('dd/MM/yyyy');
  sh.getRange('G2:G').setNumberFormat('dd/MM/yyyy');
  sh.setFrozenRows(1);
  sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function (p) { p.remove(); });
  sh.protect().setDescription('Auto-generated scoring view — do not edit').setWarningOnly(true);
}

function ensureProofFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PROOF_FOLDER_ID');
  if (id) { try { DriveApp.getFolderById(id); return id; } catch (e) { /* recreate */ } }
  const f = DriveApp.createFolder(APP.NAME + ' — Task Proofs');
  props.setProperty('PROOF_FOLDER_ID', f.getId());
  return f.getId();
}

function showWebAppLink() {
  const url = webAppUrl_() || '(not deployed yet — Deploy → New deployment → Web app)';
  SpreadsheetApp.getUi().alert('Web app link', url, SpreadsheetApp.getUi().ButtonSet.OK);
}

/* =========================================================================
 * TRIGGERS
 * ========================================================================= */

function installTriggers() {
  const handlers = ['dailyJob', 'nightlyJob', 'queueJob'];
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (handlers.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  const hour = Number(getSetting_('REMINDER_HOUR', '9'));
  ScriptApp.newTrigger('nightlyJob').timeBased().everyDays(1).atHour(1).inTimezone(APP.TZ).create();
  ScriptApp.newTrigger('dailyJob').timeBased().everyDays(1).atHour(hour).nearMinute(0).inTimezone(APP.TZ).create();
  ScriptApp.newTrigger('queueJob').timeBased().everyMinutes(10).create();
}

/* =========================================================================
 * SETTINGS
 * ========================================================================= */

const SETTING_KEYS = ['ORG_NAME', 'ADMIN_EMAIL', 'TEST_MODE', 'TEST_EMAIL', 'CC_ADMIN', 'REMINDER_HOUR', 'WEBAPP_URL', 'PROOF_VIEWERS', 'AUTO_MAIL', 'DAILY_MAIL', 'EM_LIVE_SHEET_ID', 'HELPDESK_EMAIL'];

function getSetting_(key, def) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  return v === null || v === '' ? def : v;
}

function getSettings_() {
  return {
    ORG_NAME: getSetting_('ORG_NAME', APP.ORG),
    ADMIN_EMAIL: getSetting_('ADMIN_EMAIL', ''),
    TEST_MODE: getSetting_('TEST_MODE', 'on'),
    AUTO_MAIL: getSetting_('AUTO_MAIL', 'on'),       // new-task emails (Delegation + Checklist)
    DAILY_MAIL: getSetting_('DAILY_MAIL', 'off'),   // one email per person every working morning
    DAILY_LAST: getSetting_('DAILY_LAST', ''),
    DAILY_SKIP: DAILY_SKIP,   // people left out of the daily email
    EM_LIVE_SHEET_ID: emLiveId_(),
    TEST_EMAIL: getSetting_('TEST_EMAIL', '') || (function () { try { return Session.getEffectiveUser().getEmail(); } catch (e) { return ''; } })(),
    CC_ADMIN: getSetting_('CC_ADMIN', 'no'),
    REMINDER_HOUR: getSetting_('REMINDER_HOUR', '9'),
    WEBAPP_URL: webAppUrl_(),
    PROOF_VIEWERS: getSetting_('PROOF_VIEWERS', ''),
    HELPDESK_EMAIL: getSetting_('HELPDESK_EMAIL', 'pc.zvsteels@gmail.com'),   // where Help Desk requests are emailed (server version)
    PROOF_FOLDER_URL: (function () { try { return DriveApp.getFolderById(ensureProofFolder_()).getUrl(); } catch (e) { return ''; } })(),
    SHEET_URL: SpreadsheetApp.getActive().getUrl(),
  };
}

function api_saveSettings(token, s) {
  requireAdmin_(token);
  const props = PropertiesService.getScriptProperties();
  const hourBefore = getSetting_('REMINDER_HOUR', '9');
  if (s.REMINDER_HOUR !== undefined) {
    const h = Number(s.REMINDER_HOUR);
    if (!(h >= 5 && h <= 21)) throw new Error('Reminder hour must be between 5 and 21.');
  }
  if (s.ADMIN_EMAIL && !isEmail_(s.ADMIN_EMAIL)) throw new Error('Reply-to email is not valid.');
  if (s.TEST_EMAIL && !isEmail_(s.TEST_EMAIL)) throw new Error('Test email is not valid.');
  if (s.HELPDESK_EMAIL !== undefined && !isEmail_(s.HELPDESK_EMAIL)) throw new Error('Help Desk email is not valid.');
  if (s.TEST_MODE !== undefined && ['on', 'off'].indexOf(s.TEST_MODE) < 0) throw new Error('Test mode must be on or off.');
  if (s.AUTO_MAIL !== undefined && ['on', 'off'].indexOf(s.AUTO_MAIL) < 0) throw new Error('Automail must be on or off.');
  if (s.DAILY_MAIL !== undefined && ['on', 'off'].indexOf(s.DAILY_MAIL) < 0) throw new Error('Daily email must be on or off.');
  const viewers = String(s.PROOF_VIEWERS || '').split(/[,\s;]+/).filter(Boolean);
  viewers.forEach(function (v) { if (!isEmail_(v)) throw new Error('Proof viewer "' + v + '" is not a valid email.'); });
  if (s.EM_LIVE_SHEET_ID !== undefined) {
    const raw = String(s.EM_LIVE_SHEET_ID || '').trim();
    const m = /\/d\/([a-zA-Z0-9_-]{20,})/.exec(raw);
    s.EM_LIVE_SHEET_ID = m ? m[1] : raw;
    if (s.EM_LIVE_SHEET_ID && !/^[a-zA-Z0-9_-]{20,}$/.test(s.EM_LIVE_SHEET_ID)) throw new Error('Live EM sheet: paste the Google Sheet link or its ID.');
    if (s.EM_LIVE_SHEET_ID && emIsOriginal_(s.EM_LIVE_SHEET_ID)) throw new Error('That is the ORIGINAL EM Scoring Dashboard — the app only reads it and never writes into it. Paste the link of your separate live sheet.');
    if (s.EM_LIVE_SHEET_ID) {
      try { SpreadsheetApp.openById(s.EM_LIVE_SHEET_ID).getName(); }
      catch (e) { throw new Error('This account cannot open the live EM sheet. Share it with ' + (function () { try { return Session.getEffectiveUser().getEmail(); } catch (x) { return 'pc.zvsteels@gmail.com'; } })() + ' as Editor, then save again.'); }
      PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '1');
    }
  }
  SETTING_KEYS.forEach(function (k) {
    if (s[k] !== undefined) props.setProperty(k, String(s[k]).trim());
  });
  if (s.PROOF_VIEWERS !== undefined) {
    props.setProperty('PROOF_VIEWERS', viewers.join(', '));
    const folder = DriveApp.getFolderById(ensureProofFolder_());
    const existing = folder.getViewers().map(function (u) { return u.getEmail().toLowerCase(); })
      .concat(folder.getEditors().map(function (u) { return u.getEmail().toLowerCase(); }));
    viewers.forEach(function (v) { if (existing.indexOf(v.toLowerCase()) < 0) folder.addViewer(v); });
  }
  if (String(s.REMINDER_HOUR || hourBefore) !== String(hourBefore)) installTriggers();
  log_('App', 'SETTINGS', '', 'Settings updated');
  return getSettings_();
}

/* =========================================================================
 * ACCESS — open app (decided: no login, no personal profile).
 * Anyone who has the app link can view / add / mark done.
 * Every api_* function still calls requireAdmin_() so a login can be added
 * back later in ONE place without touching the rest of the code.
 * ========================================================================= */

function requireAdmin_(token) { return true; }

function sign_(s) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret_())).replace(/=+$/, '');
}

function secret_() {
  const s = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!s) throw new Error('Run setup() first.');
  return s;
}

function safeEq_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** Personal, permanent link key for an employee (used in every email). */
function empKey_(empId) { return sign_('emp|' + empId).slice(0, 24); }

function empLink_(empId) {
  const url = webAppUrl_();
  if (!url) return '';
  return url + '?u=' + encodeURIComponent(empId) + '&k=' + empKey_(empId);
}

/* =========================================================================
 * SHEET DATA HELPERS (header-driven; all writes go through here)
 * ========================================================================= */

function sh_(name) {
  let s = SpreadsheetApp.getActive().getSheetByName(name);
  if (!s && COLS[name]) { ensureSheet_(SpreadsheetApp.getActive(), name); s = SpreadsheetApp.getActive().getSheetByName(name); }
  if (!s) throw new Error('Sheet "' + name + '" is missing. Run Task Hub → Setup.');
  return s;
}

function removedEmployee_(id, sheet, record) {
  id = String(id);
  // deleted from the EM dashboard (api_emDeleteEmployee): gone from Employees and the EM Score; their old tasks stay as history
  if ((sheet === undefined || sheet === SHEET.EMP) && deletedEmpIds_().indexOf(id) >= 0) return true;
  // Vijay's Delegation and ALCO records retain his original ID. His EM exclusion still applies.
  // All his checklist schedules / items are ALCO Factory (task IDs "AF-…", schedule IDs "S…"), so they are all kept.
  if (id === 'ID-35' && (sheet === SHEET.EMP || sheet === SHEET.DEL || sheet === SHEET.SCH || sheet === SHEET.CL)) return false;
  return ['ID-13', 'ID-35', 'ID-39'].indexOf(id) >= 0;
}
function deletedEmpIds_() { return String(getSetting_('DELETED_EMP_IDS', '')).split(',').map(function (x) { return x.trim(); }).filter(Boolean); }

function readAll_(name) {
  const s = sh_(name);
  const cols = COLS[name];
  const lr = s.getLastRow();
  if (lr < 2) return [];
  const vals = s.getRange(2, 1, lr - 1, cols.length).getValues();
  const out = [];
  for (let i = 0; i < vals.length; i++) {
    if (vals[i][0] === '' || vals[i][0] === null) continue;
    const o = { _row: i + 2 };
    for (let j = 0; j < cols.length; j++) o[cols[j]] = vals[i][j];
    if (!removedEmployee_(o.EmpID, name, o)) out.push(o);
  }
  return out;
}

function rowFromObj_(name, obj) {
  return COLS[name].map(function (c) { return clean_(obj[c]); });
}

function appendRows_(name, objs) {
  objs = objs.filter(function (obj) { return !removedEmployee_(obj.EmpID, name, obj); });
  if (!objs.length) return;
  const s = sh_(name);
  const rows = objs.map(function (o) { return rowFromObj_(name, o); });
  s.getRange(s.getLastRow() + 1, 1, rows.length, COLS[name].length).setValues(rows);
}

function getObj_(name, row) {
  const cols = COLS[name];
  const vals = sh_(name).getRange(row, 1, 1, cols.length).getValues()[0];
  const o = { _row: row };
  cols.forEach(function (c, j) { o[c] = vals[j]; });
  return o;
}

function updateObj_(name, row, patch) {
  const cols = COLS[name];
  const s = sh_(name);
  const range = s.getRange(row, 1, 1, cols.length);
  const vals = range.getValues()[0];
  Object.keys(patch).forEach(function (k) {
    const j = cols.indexOf(k);
    if (j < 0) throw new Error('Unknown column ' + k + ' in ' + name);
    vals[j] = clean_(patch[k]);
  });
  // only write back the row's own values (formulas never live in data tables)
  range.setValues([vals]);
}

function findRow_(name, id) {
  const s = sh_(name);
  const lr = s.getLastRow();
  if (lr < 2) return null;
  const hit = s.getRange(2, 1, lr - 1, 1).createTextFinder(String(id)).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : null;
}

/** Stops formula injection and trims text. Dates / numbers / booleans pass through. */
function clean_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') {
    v = v.replace(/\u0000/g, '').trim();
    if (/^[=+@]/.test(v)) v = "'" + v;
  }
  return v;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('System is busy, please try again in a few seconds.');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}

/** New columns / tabs after an update are added automatically (once per version) — no need to run setup again. */
function ensureSchema_() {
  const props = PropertiesService.getScriptProperties();
  const sig = Object.keys(COLS).map(function (k) { return k + COLS[k].length; }).join(',');
  if (props.getProperty('SCHEMA_SIG') === sig) return;
  const ss = SpreadsheetApp.getActive();
  Object.keys(COLS).forEach(function (name) { ensureSheet_(ss, name); });
  props.setProperty('SCHEMA_SIG', sig);
}

/** Actions that change tasks mark the EM Score as "dirty" → the 10-minute job rewrites the EM tabs + the live sheet. */
const EM_QUIET = /^(EM_SCORE|EM_COMMIT|AUTO_MAIL|MORNING_QUEUE|MAIL_|CL_NUDGE|DEL_NUDGE|EMAIL)/;
function log_(actor, action, ref, details) {
  if (!EM_QUIET.test(String(action))) { try { PropertiesService.getScriptProperties().setProperty('EM_DIRTY', '1'); } catch (e) {} }
  try {
    appendRows_(SHEET.LOG, [{ At: new Date(), Actor: actor, Action: action, RefID: ref || '', Details: String(details || '').slice(0, 500) }]);
  } catch (e) { console.error(e); }
}

/* =========================================================================
 * DATE HELPERS — all calendar math is done on IST "yyyy-MM-dd" strings
 * ========================================================================= */

function ymd_(d) {
  if (!d) return '';
  if (typeof d === 'string') return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
  return Utilities.formatDate(d, APP.TZ, 'yyyy-MM-dd');
}

function todayYmd_() { return ymd_(new Date()); }

function parseYmd_(s, timeHHmm) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) throw new Error('Invalid date "' + s + '". Expected YYYY-MM-DD.');
  const d = Utilities.parseDate(s + ' ' + (timeHHmm || '00:00'), APP.TZ, 'yyyy-MM-dd HH:mm');
  if (ymd_(d) !== s) throw new Error('Invalid calendar date ' + s);
  return d;
}

function dayNum_(ymd) {
  const p = ymd.split('-').map(Number);
  return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000);
}

function fromDayNum_(n) {
  const d = new Date(n * 86400000);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate());
}

function addDays_(ymd, n) { return fromDayNum_(dayNum_(ymd) + n); }

/** b - a in calendar days (IST), accepts Date or ymd. */
function daysBetween_(a, b) { return dayNum_(ymd_(b)) - dayNum_(ymd_(a)); }

/** ISO weekday 1=Mon … 7=Sun */
function isoWeekday_(ymd) { const w = new Date(dayNum_(ymd) * 86400000).getUTCDay(); return w === 0 ? 7 : w; }

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function fmtNice_(ymd) {
  if (!ymd) return '';
  return Utilities.formatDate(parseYmd_(ymd, '12:00'), APP.TZ, 'EEE, dd MMM yyyy');
}

function stamp_(d) { return d instanceof Date ? Utilities.formatDate(d, APP.TZ, 'yyyy-MM-dd HH:mm') : (d || ''); }

function colLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function isEmail_(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim()); }

function randomId_(len) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

/* =========================================================================
 * EMPLOYEES
 * ========================================================================= */

function isActive_(e) { return e.Active === true || String(e.Active).toUpperCase() === 'TRUE' || e.Active === 'Yes'; }

function getEmployees_() { return readAll_(SHEET.EMP); }

function getEmployee_(empId) {
  const all = getEmployees_();
  for (let i = 0; i < all.length; i++) if (String(all[i].EmpID) === String(empId)) return all[i];
  return null;
}

function empToClient_(e) {
  return {
    EmpID: String(e.EmpID), Name: e.Name, DelegationName: e.DelegationName, ChecklistName: e.ChecklistName,
    Email: e.Email, Phone: String(e.Phone || ''), Department: e.Department, Location: e.Location, Active: isActive_(e), EmailOK: e.EmailOK || '',
    AlsoIn: e.AlsoIn || '', InHRList: e.InHRList || '',
  };
}

function api_saveEmployee(token, f) {
  requireAdmin_(token);
  return withLock_(function () {
    const name = String(f.Name || '').trim();
    const email = String(f.Email || '').trim().toLowerCase();
    if (!name) throw new Error('Name is required.');
    if (email && !isEmail_(email)) throw new Error('This email is not valid. Leave it empty if the person has none yet (no emails are sent to them).');
    const all = getEmployees_();
    let empId = String(f.EmpID || '').trim();
    const isNew = !f._existing;
    const old = isNew ? null : (all.filter(function (e) { return String(e.EmpID) === empId; })[0] || null);
    // a changed (or new) mobile number must be a real 10-digit number; an untouched old value is kept as it is
    // (an untouched number is kept EXACTLY, e.g. "9820078069 / 9820222206" from the old Delegation app)
    const digits = String(f.Phone || '').replace(/[^\d+]/g, '');
    let phone = '';
    if (old && digits === String(old.Phone || '').replace(/[^\d+]/g, '')) phone = String(old.Phone || '');
    else if (digits) phone = normalizePhone_(digits);
    if (isNew) {
      if (!empId) {
        let max = 0;
        all.forEach(function (e) { const m = /^ID-(\d+)$/i.exec(String(e.EmpID)); if (m) max = Math.max(max, Number(m[1])); });
        empId = 'ID-' + (max + 1);
      }
      if (all.some(function (e) { return String(e.EmpID).toLowerCase() === empId.toLowerCase(); })) throw new Error('Employee ID ' + empId + ' already exists.');
    }
    // A shared email is allowed only after it is confirmed (EmailOK = "Shared OK"); until then emails to it are held.
    const before = old;
    const rec = {
      EmpID: empId, Name: name,
      DelegationName: String(f.DelegationName || '').trim() || name,
      ChecklistName: String(f.ChecklistName || '').trim() || name,
      Email: email, Phone: phone, Department: String(f.Department || '').trim(), Location: String(f.Location || '').trim(),
      Active: f.Active === false ? false : true, UpdatedAt: new Date(),
      AlsoIn: f.AlsoIn === undefined ? (old ? old.AlsoIn || '' : '') : (/^(ZV|Alco)$/.test(String(f.AlsoIn)) ? String(f.AlsoIn) : ''),
      InHRList: f.InHRList === undefined ? (old ? old.InHRList || '' : '') : (String(f.InHRList) === 'No' ? 'No' : ''),
      EmailOK: (before && String(before.Email).toLowerCase() === email) ? (f.EmailOK !== undefined ? f.EmailOK : before.EmailOK || '') : (f.EmailOK || ''),
    };
    if (!isNew && old && isActive_(old) && rec.Active === false && openWorkCount_(openWork_(empId))) {
      throw new Error(name + ' still has open tasks. Use "Remove" in Employees — it lets you choose who takes all of them over.');
    }
    if (isNew) {
      rec.CreatedAt = new Date();
      appendRows_(SHEET.EMP, [rec]);
    } else {
      const row = findRow_(SHEET.EMP, empId);
      if (!row) throw new Error('Employee not found.');
      updateObj_(SHEET.EMP, row, rec);
      propagateEmployee_(rec, old);
      if (old && String(old.Name || '') !== name) markEmNameEdited_(empId);
    }
    log_('App', isNew ? 'EMP_ADD' : 'EMP_EDIT', empId, name + ' <' + email + '>');
    // emails that were held for this person (or for anyone sharing the old/new inbox) are re-checked
    getEmployees_().forEach(function (e) { const m = String(e.Email).toLowerCase(); if (String(e.EmpID) === empId || m === email || (before && m === String(before.Email).toLowerCase())) releaseHeld_(e.EmpID); });
    return empToClient_(rec);
  });
}

/** Indian mobile → 10 digits ("+91 98765 43210", "09876543210" → "9876543210"). Throws if it is not a valid number. */
function normalizePhone_(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) d = d.slice(2);
  else if (d.length === 11 && d.charAt(0) === '0') d = d.slice(1);
  if (!/^[6-9]\d{9}$/.test(d)) throw new Error('Mobile number should be 10 digits (starting with 6, 7, 8 or 9).');
  return d;
}

/**
 * Change ONLY the email and/or mobile number of one person (used from Add task / Edit task).
 * Everything else in the profile stays as it is. All pending tasks, schedules and queued emails
 * follow the new contact (through api_saveEmployee → propagateEmployee_ and the send-time checks).
 */
function api_updateContact(token, f) {
  requireAdmin_(token);
  const e = getEmployee_(String(f && f.empId || ''));
  if (!e) throw new Error('Person not found — refresh the page and try again.');
  const email = f.email === undefined ? String(e.Email || '') : String(f.email || '').trim().toLowerCase();
  const phone = f.phone === undefined ? String(e.Phone || '') : String(f.phone || '').trim();
  const sameMail = email === String(e.Email || '').toLowerCase();
  const samePhone = phone.replace(/\D/g, '') === String(e.Phone || '').replace(/\D/g, '');
  if (sameMail && samePhone) return { changed: false, employee: empToClient_(e) };
  const saved = api_saveEmployee(token, {
    _existing: true, EmpID: String(e.EmpID), Name: e.Name, DelegationName: e.DelegationName, ChecklistName: e.ChecklistName,
    Email: email, Phone: phone, Department: e.Department, Location: e.Location, Active: isActive_(e),
  });
  log_('App', 'EMP_CONTACT', String(e.EmpID), (sameMail ? '' : 'email ' + e.Email + ' → ' + email + ' ') + (samePhone ? '' : 'mobile ' + (e.Phone || '-') + ' → ' + saved.Phone));
  const sharedWith = getEmployees_().filter(function (x) { return String(x.EmpID) !== String(e.EmpID) && isActive_(x) && String(x.Email).toLowerCase() === saved.Email; })
    .map(function (x) { return x.DelegationName || x.Name; });
  return { changed: true, emailChanged: !sameMail, phoneChanged: !samePhone, employee: saved, sharedWith: sharedWith };
}

/**
 * A corrected name is used everywhere: every task, schedule, checklist row, EM correction and commitment of the person
 * (done and old ones too). Email and mobile number follow only on pending tasks and schedules; history keeps them.
 * The old Delegation app's own cells (OldName) are never changed.
 */
function propagateEmployee_(e, old) {
  propagateEmployeeName_(e, old);
  propagateEmployeeContact_(e);
}

/** Only when a name really changed (a save that changes only the email leaves every old row as it is). */
function propagateEmployeeName_(e, old) {
  const id = String(e.EmpID), dn = e.DelegationName || e.Name, cn = e.ChecklistName || e.Name;
  const fullChanged = !old || String(old.Name || '') !== String(e.Name) || String(old.DelegationName || '') !== String(dn);
  const clChanged = !old || String(old.ChecklistName || '') !== String(cn);
  if (!fullChanged && !clChanged) return;
  if (fullChanged) readAll_(SHEET.DEL).forEach(function (t) {
    if (String(t.EmpID) === id && (t.Name !== e.Name || t.DelegationName !== dn)) updateObj_(SHEET.DEL, t._row, { Name: e.Name, DelegationName: dn });
  });
  if (clChanged) readAll_(SHEET.SCH).forEach(function (s) {
    if (String(s.EmpID) === id && s.Name !== cn) updateObj_(SHEET.SCH, s._row, { Name: cn, UpdatedAt: new Date() });
  });
  if (clChanged) readAll_(SHEET.CL).forEach(function (c) {
    if (String(c.EmpID) === id && c.Name !== cn) updateObj_(SHEET.CL, c._row, { Name: cn });
  });
  if (fullChanged) [SHEET.ADJ, SHEET.COMMIT].forEach(function (sheet) {
    readAll_(sheet).forEach(function (a) { if (String(a.EmpID) === id && a.Name !== e.Name) updateObj_(sheet, a._row, { Name: e.Name }); });
  });
}

/** EM Score shows the name of the original Master doer list, except for people whose name was corrected in the app. */
function emNameEdited_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('EM_NAME_EDITED') || '{}'); } catch (e) { return {}; }
}
function markEmNameEdited_(empId) {
  const m = emNameEdited_();
  m[String(empId)] = 1;
  PropertiesService.getScriptProperties().setProperty('EM_NAME_EDITED', JSON.stringify(m));
}

/** Keep pending tasks pointed at the latest email / phone of the employee. History stays untouched. */
function propagateEmployeeContact_(e) {
  readAll_(SHEET.DEL).forEach(function (t) {
    if (String(t.EmpID) === String(e.EmpID) && (t.Status === 'Pending' || t.Status === 'On Hold') &&
      (t.Email !== e.Email || t.Name !== e.Name || t.DelegationName !== e.DelegationName || String(t.Phone) !== String(e.Phone))) {
      updateObj_(SHEET.DEL, t._row, { Email: e.Email, Name: e.Name, DelegationName: e.DelegationName, Phone: e.Phone });
    }
  });
  readAll_(SHEET.SCH).forEach(function (s) {
    if (String(s.EmpID) === String(e.EmpID) && (s.Email !== e.Email || s.Name !== e.ChecklistName)) {
      updateObj_(SHEET.SCH, s._row, { Email: e.Email, Name: e.ChecklistName, UpdatedAt: new Date() });
    }
  });
  readAll_(SHEET.CL).forEach(function (c) {
    if (String(c.EmpID) === String(e.EmpID) && c.Status === 'Pending' &&
      (c['Email of Person Accountable'] !== e.Email || c.Name !== e.ChecklistName)) {
      updateObj_(SHEET.CL, c._row, { 'Email of Person Accountable': e.Email, Name: e.ChecklistName });
    }
  });
}

/* =========================================================================
 * HOLIDAYS
 * ========================================================================= */

function holidaySet_() {
  const set = {};
  readAll_(SHEET.HOL).forEach(function (h) { const k = ymd_(h.Date); if (k) set[k] = h.Name || 'Holiday'; });
  return set;
}

/** Weekly off (ISO weekday) of an employee: Factory staff (ZV and ALCO) are off on Friday (5), everyone else on Sunday (7). */
function weekOffOf_(emp) { return /factory/i.test(String((emp && emp.Location) || '')) ? 5 : 7; }

function isWorkingDay_(ymd, hol, off) { return isoWeekday_(ymd) !== (off || 7) && !hol[ymd]; }

function nextWorkingDay_(ymd, hol, off) {
  let d = ymd;
  for (let i = 0; i < 60; i++) { if (isWorkingDay_(d, hol, off)) return d; d = addDays_(d, 1); }
  return ymd;
}

/** Same rule as the old checklist system: a due date on the weekly off (Sunday; Factory: Friday) / holiday moves to the PREVIOUS working day. */
function prevWorkingDay_(ymd, hol, off) {
  let d = ymd;
  for (let i = 0; i < 60; i++) { if (isWorkingDay_(d, hol, off)) return d; d = addDays_(d, -1); }
  return ymd;
}

function api_addHoliday(token, dateYmd, name) {
  requireAdmin_(token);
  return withLock_(function () {
    const d = parseYmd_(dateYmd);
    if (holidaySet_()[dateYmd]) throw new Error('That date is already a holiday.');
    appendRows_(SHEET.HOL, [{ Date: d, Name: String(name || 'Holiday').trim() }]);
    log_('App', 'HOLIDAY_ADD', dateYmd, name);
    reshiftChecklistForHolidays_();
    return true;
  });
}

function api_removeHoliday(token, dateYmd) {
  requireAdmin_(token);
  return withLock_(function () {
    const rows = readAll_(SHEET.HOL).filter(function (h) { return ymd_(h.Date) === dateYmd; });
    rows.sort(function (a, b) { return b._row - a._row; }).forEach(function (h) { sh_(SHEET.HOL).deleteRow(h._row); });
    log_('App', 'HOLIDAY_DEL', dateYmd, '');
    reshiftChecklistForHolidays_();
    return true;
  });
}

/* =========================================================================
 * BOOTSTRAP — everything the admin app needs in one call
 * ========================================================================= */

function api_bootstrap(token) {
  requireAdmin_(token);
  ensureSchema_();
  const today = todayYmd_();
  const hol = holidaySet_();
  const empMap = {};   // EmpID → employee (weekly off of each recurring task)
  getEmployees_().forEach(function (e) { empMap[String(e.EmpID)] = e; });
  const del = readAll_(SHEET.DEL);
  const cl = readAll_(SHEET.CL);
  const alcoSchedules = {};
  cl.forEach(function (row) {
    if (/^A[OF]-/.test(String(row['Task ID']))) alcoSchedules[row.ScheduleID] = true;
  });
  const cutoffDel = addDays_(today, -120);
  const cutoffCl = addDays_(today, -45);
  const q = readAll_(SHEET.QUEUE);
  // email status per task (latest entry per kind) and per employee (last email)
  const byRef = {}, byEmp = {};
  q.forEach(function (x) {
    const ref = String(x.RefID);
    const e = { s: x.Status, t: stamp_(x.SentAt || x.CreatedAt), test: /^TEST/.test(String(x.Error || '')), why: x.Status === 'Sent' ? '' : String(x.Error || '') };
    (byRef[ref] = byRef[ref] || {})[x.Kind] = e;
    if (x.Status === 'Sent') {
      const k = String(x.EmpID), cur = byEmp[k];
      if (!cur || e.t > cur.t) byEmp[k] = { t: e.t, kind: x.Kind, test: e.test };
    }
  });
  return {
    today: today,
    now: stamp_(new Date()),
    checklistRoster: checklistRosterLive_(),
    version: APP.VERSION,
    settings: getSettings_(),
    employees: (function () { const all = getEmployees_(); const owners = emailOwners_(all); return all.map(function (e) { const o = empToClient_(e); o.lastMail = byEmp[String(e.EmpID)] || null; o.emailHealth = emailHealth_(e, owners); return o; }); })(),
    holidays: Object.keys(hol).sort().map(function (k) { return { date: k, name: hol[k] }; }),
    delegation: del.filter(function (t) {
      return t.Status === 'Pending' || t.Status === 'On Hold' || (t.Status === 'Completed' && (t.CompletedAt ? ymd_(t.CompletedAt) : ymd_(t.PlannedDate)) >= cutoffDel) ||
        ((t.Status === 'Week Shifted' || t.Status === 'Cancelled') && ymd_(t.PlannedDate) >= cutoffDel);
    }).map(function (t) { const o = delToClient_(t); o.mail = byRef[String(t.TaskID)] || {}; return o; }),
    checklist: cl.filter(function (c) {
      return c.Status === 'Pending' || c.Status === 'Completed' || ((c.Status === 'Not Done' || c.Status === 'Cancelled') && String(c.DueDay) >= cutoffCl) ||
        (c.Status === 'Cancelled' && c.DeletedAt && ymd_(c.DeletedAt) >= cutoffCl);
    }).map(function (c) { const o = clToClient_(c); o.company = alcoSchedules[c.ScheduleID] || /^ALCO-/.test(c.ScheduleID) ? 'Alco' : 'ZV'; o.mail = byRef[String(c['Task ID'])] || {}; return o; }),
    schedules: readAll_(SHEET.SCH).map(function (s) {
      const o = schToClient_(s, hol, today, empMap[String(s.EmpID)] || null);
      o.company = alcoSchedules[s.ScheduleID] || /^ALCO-/.test(s.ScheduleID) ? 'Alco' : 'ZV';
      return o;
    }),
    mail: {
      quota: MailApp.getRemainingDailyQuota(),
      queued: q.filter(function (x) { return x.Status === 'Queued'; }).length,
      held: q.filter(function (x) { return x.Status === 'Held'; }).map(function (x) { return { name: x.Name, to: x.To, kind: x.Kind, reason: x.Error, empId: String(x.EmpID) }; }),
      forecast: [forecastMorning_(addDays_(today, 1)), forecastMorning_(addDays_(today, 2))],
      recent: q.slice(-40).reverse().map(function (x) {
        return { to: x.To, name: x.Name, kind: x.Kind, status: x.Status, created: stamp_(x.CreatedAt), sent: stamp_(x.SentAt), error: x.Error };
      }),
    },
  };
}


/**
 * Checklist people per company = the fixed roster (ChecklistRoster.gs) + every active employee added later in Employees
 * (9 Dec 2026: Nausheen was added but appeared in neither checklist). Company comes from Location: "Alco - …" → ALCO, else ZV.
 */
function checklistRosterLive_() {
  const r = JSON.parse(JSON.stringify(CHECKLIST_ROSTER));
  const lc = function (x) { return String(x || '').trim().toLowerCase(); };
  getEmployees_().forEach(function (e) {
    if (!isActive_(e)) return;
    const strip = function (x) { return String(x || '').replace(/\s*\(\s*(zv|alco)[^)]*\)\s*$/i, '').trim(); };   // "(Alco Office)", "( ZV Factory)", "(Alco- Factory)"…
    const raw = strip(e.ChecklistName || e.Name);
    if (!raw) return;
    const alias = Object.keys(r.aliases).filter(function (n) { return lc(n) === lc(raw); })[0];
    const key = alias ? r.aliases[alias] : raw;
    const co = /^alco/i.test(String(e.Location || '')) ? 'Alco' : 'ZV';
    // already there under the same name, the full name, or a short first name ("Veena" for "Veena Gawde")
    const names = [key, raw, strip(e.Name)].map(lc);
    const keys = Object.keys(r.companies[co]);
    const hit = keys.filter(function (n) { return names.indexOf(lc(n)) >= 0; })[0] ||
      keys.filter(function (n) { return names.some(function (x) { return x.indexOf(lc(n) + ' ') === 0; }); })[0];
    if (!hit) r.companies[co][key] = String(e.Department || '').trim() || 'Other';
    else if (lc(hit) !== lc(key) && !alias) r.aliases[raw] = hit;   // "Veena Gawde" → "Veena": the page looks people up by exact name / alias only
  });
  return r;
}
