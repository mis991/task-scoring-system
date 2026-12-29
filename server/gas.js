'use strict';
/**
 * Runs the SAME server code as the Google version (src/*.gs) inside Node, unchanged.
 * The Google services it uses (SpreadsheetApp, PropertiesService, MailApp, DriveApp, LockService, Utilities …)
 * are provided here with the same behaviour, backed by SQLite (store.js), Gmail SMTP (mail.js) and local files.
 * So every formula, rule and calculation is exactly the one that passed the test suites.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const mail = require('./mail');
const google = require('./google');

const OFF = 330 * 60000;   // IST = UTC+5:30, no daylight saving (same as Apps Script with Asia/Kolkata)
const pad = n => String(n).padStart(2, '0');
const DN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const GS_FILES = ['Code', 'SeedData', 'SeedHistory', 'SeedDelegation', 'Logo', 'Seed', 'Delegation', 'Checklist', 'ChecklistStopped', 'ChecklistRoster', 'Mailer', 'Employee', 'Login', 'Scoring', 'Fms'];

function a1(ref) {   // "B7" / "A2:D" → {r, c, nr, nc}
  const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i.exec(String(ref).trim());
  if (!m) throw new Error('Bad range ' + ref);
  const col = s => s.toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const r = m[2] ? +m[2] : 1, c = col(m[1]);
  const r2 = m[3] ? (m[4] ? +m[4] : null) : r, c2 = m[3] ? col(m[3]) : c;
  return { r, c, nr: r2 === null ? null : r2 - r + 1, nc: c2 - c + 1 };
}

const isDate = v => Object.prototype.toString.call(v) === '[object Date]';
const chain = () => { const p = new Proxy(function () {}, { get: () => () => p, apply: () => p }); return p; };

function createRuntime(opts) {
  const { store, srcDir, filesDir, baseUrl, log } = opts;
  fs.mkdirSync(filesDir, { recursive: true });

  /* ---------------- sheets (in memory, written to SQLite after every call) ---------------- */
  let CDate = Date;                  // the Date of the script's own context (set below) — so `x instanceof Date` works in the .gs code
  let order = [];                    // sheet names in tab order
  const sheets = {};
  const dropped = new Set();
  let propsMem = store.loadProps();
  let propsDirty = {};

  function Sheet(name, rows) { this.name = name; this.rows = rows || []; this.dirty = new Set(); this.full = false; this.touched = false; }
  Sheet.prototype = {
    _mark(i) { this.dirty.add(i); this.touched = true; },
    _structural() { this.full = true; this.touched = true; },
    getName() { return this.name; },
    getLastRow() { let n = this.rows.length; while (n > 0 && (!this.rows[n - 1] || this.rows[n - 1].every(v => v === '' || v == null))) n--; return n; },
    getLastColumn() { return Math.max(0, ...this.rows.map(r => (r || []).length)); },
    getMaxRows() { return Math.max(1000, this.rows.length + 100); },
    getMaxColumns() { return Math.max(26, this.getLastColumn()); },
    getRange(r, c, nr, nc) {
      if (typeof r === 'string') { const x = a1(r); return new Range(this, x.r, x.c, x.nr === null ? Math.max(1, this.getLastRow() - x.r + 1) : x.nr, x.nc); }
      return new Range(this, r, c, nr || 1, nc || 1);
    },
    getDataRange() { return new Range(this, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); },
    appendRow(v) { return this.getRange(this.getLastRow() + 1, 1, 1, v.length).setValues([v]); },
    deleteRow(r) { this.rows.splice(r - 1, 1); this._structural(); },
    deleteRows(r, n) { this.rows.splice(r - 1, n); this._structural(); },
    insertRowsAfter() { return this; },
    clear() { this.rows = []; this._structural(); return this; },
    clearContents() { return this.clear(); },
    setFrozenRows() {}, setFrozenColumns() {}, setColumnWidth() {}, setColumnWidths() {}, autoResizeColumns() {}, hideColumns() {}, setTabColor() {},
    getProtections() { return []; }, protect() { return chain(); },
  };
  function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  Range.prototype = {
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = this.sh.rows[this.r - 1 + i] || [], o = [];
        for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v === undefined || v === null ? '' : (isDate(v) ? new CDate(v.getTime()) : v)); }
        out.push(o);
      }
      return out;
    },
    getDisplayValues() { return this.getValues().map(r => r.map(v => (isDate(v) ? fmt(v, 'dd/MM/yyyy HH:mm:ss') : String(v)))); },
    getValue() { return this.getValues()[0][0]; },
    setValues(v) {
      if (v.length !== this.nr || v.some(r => r.length !== this.nc)) throw new Error('The number of rows or columns in the data does not match the range.');
      v.forEach((row, i) => {
        const k = this.r - 1 + i;
        const R = this.sh.rows[k] = this.sh.rows[k] || [];
        row.forEach((x, j) => { R[this.c - 1 + j] = (typeof x === 'string' && x[0] === "'") ? x.slice(1) : (x === undefined || x === null ? '' : x); });
        this.sh._mark(k);
      });
      for (let i = 0; i < this.sh.rows.length; i++) if (!this.sh.rows[i]) { this.sh.rows[i] = []; this.sh._mark(i); }
      return this;
    },
    setValue(x) { return this.setValues([[x]]); },
    clearContent() {
      for (let i = 0; i < this.nr; i++) { const k = this.r - 1 + i, row = this.sh.rows[k]; if (row) { for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = ''; this.sh._mark(k); } }
      return this;
    },
    clear() { return this.clearContent(); },
    createTextFinder(t) {
      const self = this;
      return { matchEntireCell() { return this; }, matchCase() { return this; }, findNext() { const v = self.getValues(); for (let i = 0; i < v.length; i++) if (String(v[i][0]) === String(t)) return { getRow: () => self.r + i }; return null; } };
    },
    getRow() { return this.r; }, getColumn() { return this.c; }, getNumRows() { return this.nr; }, getNumColumns() { return this.nc; },
  };
  // formatting calls have no meaning in a database → accepted and ignored
  ['setNumberFormat', 'setNumberFormats', 'setFontWeight', 'setFontWeights', 'setBackground', 'setBackgrounds', 'setFontColor', 'setFontColors', 'setFormula', 'setFormulas',
    'setHorizontalAlignment', 'setVerticalAlignment', 'setWrap', 'setFontSize', 'setFontStyle', 'setBorder', 'merge', 'setNote', 'setDataValidation', 'protect', 'setWrapStrategy', 'setFontFamily']
    .forEach(f => { Range.prototype[f] = function () { return this; }; });

  function loadAll() {
    order = []; Object.keys(sheets).forEach(k => delete sheets[k]); dropped.clear();
    store.loadSheets().forEach(s => { s.rows.forEach(r => r.forEach((v, j) => { if (isDate(v)) r[j] = new CDate(v.getTime()); })); sheets[s.name] = new Sheet(s.name, s.rows); order.push(s.name); });
    propsMem = store.loadProps(); propsDirty = {};
  }

  const SS = {
    getId: () => 'SQLITE-DB',
    getName: () => 'ZV Task Hub database',
    getUrl: () => baseUrl + '/admin/download-db',
    getSheetByName: n => sheets[n] || null,
    getSheets: () => order.map(n => sheets[n]),
    insertSheet(n) { if (sheets[n]) throw new Error('A sheet with the name "' + n + '" already exists.'); sheets[n] = new Sheet(n); sheets[n]._structural(); order.push(n); dropped.delete(n); return sheets[n]; },
    deleteSheet(s) { const n = s.name || s; delete sheets[n]; order = order.filter(x => x !== n); dropped.add(n); },
    setSpreadsheetTimeZone() {}, getSpreadsheetTimeZone: () => 'Asia/Kolkata',
  };

  /** Writes everything changed since the last commit to SQLite in one transaction. */
  function commit() {
    google.flush(log, id => { try { return ctx.emIsOriginal_(id) || id === ctx.emSourceId_() || ctx.FMS_SOURCES.some(f => f.id === id); } catch (e) { return true; } });   // originals + the FMS sheets: read only
    const ch = { sheets: [], dropped: [...dropped], props: propsDirty };
    order.forEach((n, pos) => { const s = sheets[n]; if (s.touched) ch.sheets.push({ name: n, pos, full: s.full, rows: s.rows, dirty: s.dirty }); });
    if (!ch.sheets.length && !ch.dropped.length && !Object.keys(ch.props).length) return;
    store.commit(ch);
    order.forEach(n => { const s = sheets[n]; s.dirty = new Set(); s.full = false; s.touched = false; });
    dropped.clear(); propsDirty = {};
  }

  /* ---------------- other Google services ---------------- */
  const fmt = (d, f) => {
    const x = new Date(d.getTime() + OFF);
    const m = { yyyy: x.getUTCFullYear(), MM: pad(x.getUTCMonth() + 1), dd: pad(x.getUTCDate()), HH: pad(x.getUTCHours()), mm: pad(x.getUTCMinutes()), ss: pad(x.getUTCSeconds()),
      EEEE: DN[x.getUTCDay()], EEE: DN[x.getUTCDay()].slice(0, 3), MMMM: MN[x.getUTCMonth()], MMM: MN[x.getUTCMonth()].slice(0, 3), yy: String(x.getUTCFullYear()).slice(2), d: x.getUTCDate(), M: x.getUTCMonth() + 1 };
    return f.replace(/EEEE|EEE|MMMM|MMM|yyyy|yy|MM|dd|HH|mm|ss/g, k => m[k]);
  };
  const Blob = (bytes, mime, name) => ({
    _bytes: Buffer.from(bytes || []), _mime: mime || 'application/octet-stream', _name: name || 'file',
    getBytes() { return [...this._bytes]; }, getContentType() { return this._mime; }, getName() { return this._name; }, setName(n) { this._name = n; return this; },
    getDataAsString() { return this._bytes.toString('utf8'); }, copyBlob() { return Blob(this._bytes, this._mime, this._name); },
  });
  const Utilities = {
    formatDate: (d, tz, f) => fmt(d, f),
    parseDate(s, tz, f) {
      return new CDate(Utilities._parse(s));
    },
    _parse(s) {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(s).trim());
      if (!m) throw new Error('Could not parse date "' + s + '"');
      return (Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - OFF);
    },
    getUuid: () => crypto.randomUUID(),
    computeDigest: (a, s) => [...crypto.createHash(a === 'MD5' ? 'md5' : 'sha256').update(String(s)).digest()].map(b => (b > 127 ? b - 256 : b)),
    computeHmacSha256Signature: (s, k) => [...crypto.createHmac('sha256', String(k)).update(String(s)).digest()].map(b => (b > 127 ? b - 256 : b)),
    base64Encode: b => Buffer.from(typeof b === 'string' ? Buffer.from(b) : (b._bytes || b.map(x => x & 255))).toString('base64'),
    base64EncodeWebSafe: b => Buffer.from(typeof b === 'string' ? Buffer.from(b) : (b._bytes || b.map(x => x & 255))).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
    base64Decode: s => [...Buffer.from(String(s), 'base64')].map(b => (b > 127 ? b - 256 : b)),
    newBlob: (b, m, n) => Blob(typeof b === 'string' ? Buffer.from(b) : (b || []).map(x => x & 255), m, n),
    sleep(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(ms, 5000)); },
    DigestAlgorithm: { SHA_256: 'SHA_256', MD5: 'MD5' }, Charset: { UTF_8: 'UTF_8' },
  };
  const Props = {
    getProperty: k => (Object.prototype.hasOwnProperty.call(propsMem, k) ? propsMem[k] : null),
    setProperty(k, v) { propsMem[k] = String(v); propsDirty[k] = String(v); return Props; },
    deleteProperty(k) { delete propsMem[k]; propsDirty[k] = null; return Props; },
    getProperties: () => Object.assign({}, propsMem),
    setProperties(o) { Object.keys(o).forEach(k => Props.setProperty(k, o[k])); return Props; },
  };
  // Node runs one call at a time, so a lock is always free inside a call (requests are queued, never mixed).
  const Lock = () => ({ tryLock: () => true, waitLock() {}, releaseLock() {}, hasLock: () => true });
  const sender = () => mail.senderAddress() || 'pc.zvsteels@gmail.com';
  const files = {
    folderUrl: baseUrl + '/files/',
    createFile(blob) {
      const id = crypto.randomBytes(18).toString('base64url');
      const name = String(blob._name || 'file').replace(/[^\w.\- ]+/g, '_');
      fs.writeFileSync(path.join(filesDir, id), blob._bytes);
      store.addFile(id, name, blob._mime, blob._bytes.length);
      return { getId: () => id, getName: () => name, getUrl: () => baseUrl + '/files/' + id + '/' + encodeURIComponent(name), setTrashed(t) { if (t) store.trashFile(id); return this; } };
    },
  };
  const folder = { getId: () => 'LOCAL-PROOFS', getUrl: () => files.folderUrl, createFile: b => files.createFile(b), getViewers: () => [], getEditors: () => [], addViewer() { return folder; }, addEditor() { return folder; } };

  const ctx = vm.createContext({
    console: { log: (...a) => log('info', a.join(' ')), info: (...a) => log('info', a.join(' ')), warn: (...a) => log('warn', a.join(' ')), error: (...a) => log('error', a.map(x => (x && x.stack) || x).join(' ')) },
    Logger: { log: (...a) => log('info', a.join(' ')) },
    Utilities,
    Session: { getEffectiveUser: () => ({ getEmail: sender }), getActiveUser: () => ({ getEmail: () => '' }), getScriptTimeZone: () => 'Asia/Kolkata' },
    SpreadsheetApp: {
      getActive: () => SS, getActiveSpreadsheet: () => SS, flush() {},
      openById: id => google.openById(id),
      ProtectionType: { SHEET: 'SHEET', RANGE: 'RANGE' },
      getUi() { throw new Error('No spreadsheet UI on the server.'); },
    },
    PropertiesService: { getScriptProperties: () => Props },
    LockService: { getScriptLock: Lock, getDocumentLock: Lock, getUserLock: Lock },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {}, remove() {}, getAll: () => ({}), putAll() {} }) },
    MailApp: {
      getRemainingDailyQuota: () => mail.remainingQuota(store),
      sendEmail(o) { mail.send(store, o); },
    },
    GmailApp: { sendEmail(to, subject, body, o) { mail.send(store, Object.assign({ to, subject, body }, o || {})); } },
    DriveApp: { createFolder: () => folder, getFolderById: () => folder },
    ScriptApp: { getService: () => ({ getUrl: () => baseUrl + '/exec' }), getProjectTriggers: () => [], newTrigger: () => chain(), deleteTrigger() {} },
    HtmlService: { createHtmlOutputFromFile: f => ({ getContent: () => fs.readFileSync(path.join(srcDir, f + '.html'), 'utf8') }) },
  });
  if (opts.now) {   // tests only: a fixed clock, so results can be compared byte for byte
    ctx.__now = opts.now;
    vm.runInContext('(function () { const R = Date; class D extends R { constructor(...a) { if (a.length === 0) super(__now()); else super(...a); } static now() { return __now(); } } globalThis.Date = D; })();', ctx);
  }
  CDate = vm.runInContext('Date', ctx);
  google.setDateCtor(CDate);
  loadAll();
  for (const f of GS_FILES) {
    const file = path.join(srcDir, f + '.gs');
    vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
  }

  /**
   * Runs one server function exactly like Apps Script would, then saves all its changes.
   * Like Apps Script, writes made before an error are kept (emails may already have gone out).
   */
  function call(fn, args) {
    if (typeof ctx[fn] !== 'function') throw new Error('Unknown function ' + fn);
    let result, err = null;
    try { result = ctx[fn].apply(null, args || []); } catch (e) { err = e; }
    commit();
    if (err) throw err;
    return result;
  }
  function evalJs(code) { const r = vm.runInContext(code, ctx); commit(); return r; }

  return { call, evalJs, commit, has: fn => typeof ctx[fn] === 'function', sheetNames: () => order.slice(), reload: loadAll, ctx };
}

module.exports = { createRuntime };
