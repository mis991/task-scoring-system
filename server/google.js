'use strict';
/**
 * SpreadsheetApp.openById on the server — used for exactly two things, same as the Google version:
 *   1. READ the original "EM Scoring Dashboard" (Factory / ALCO / D2C / Hiring / Firing numbers of last week)
 *   2. WRITE the optional live EM sheet (Settings → live sheet link)
 * Works through the Google Sheets API with a service account (GOOGLE_SERVICE_ACCOUNT_FILE in .env).
 * Share the original dashboard with the service-account email as VIEWER and the live sheet as EDITOR.
 * The original sheets are only ever read; writes go only to the live sheet the user configured.
 * Values written to a remote sheet are buffered and sent in one batch when the server call ends (flush()).
 */
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const OFF = 330 * 60000;
let CDate = Date;
const pending = new Map();   // id → RemoteBook with unsaved changes

function setDateCtor(D) { CDate = D; }

/*
 * Reads (meta / values) of a background job are fetched AHEAD, asynchronously, so the job does not hold the one-call-at-a-time
 * queue while Google answers (that froze "mark done" for 10–30 s every 10 minutes). record() notes which reads a job made;
 * prefetch() fetches the same reads before the next run; worker() then answers them from the cache (each answer used once,
 * at most 10 minutes old). Writes and anything not prefetched still go to Google directly.
 */
const READ_OPS = { meta: 1, values: 1 };
const cache = new Map();   // request JSON → { t, data }
let recording = null;
function record(on) { const r = recording; recording = on ? new Set() : null; return r; }

function parseRes(stdout, err, stderr) {
  let res = null;
  try { res = JSON.parse(String(stdout || '').trim().split('\n').pop()); } catch (e) { res = null; }
  if (!res) throw new Error('Google Sheets request failed: ' + ((err && err.message) || String(stderr || '').slice(0, 300) || 'no answer'));
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

function worker(req) {
  const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
  if (!keyFile) throw new Error('Google Sheets is not connected on this server — set GOOGLE_SERVICE_ACCOUNT_FILE in the .env file (README → Google connection) and share the sheet with the service-account email.');
  const key = JSON.stringify(req);
  if (READ_OPS[req.op]) {
    if (recording) recording.add(key);
    const c = cache.get(key);
    if (c) { cache.delete(key); if (Date.now() - c.t < 10 * 60000) return c.data; }
  }
  const r = spawnSync(process.execPath, [path.join(__dirname, 'google-worker.js')], { input: key, encoding: 'utf8', timeout: 90000, env: process.env, maxBuffer: 64 * 1024 * 1024 });
  return parseRes(r.stdout, r.error, r.stderr);
}

/** Fetch these read requests (JSON strings) in the background, 4 at a time. A failed one is skipped: the job then reads it directly. */
function prefetchOne(key) {
  return new Promise(resolve => {
    let out = '', errOut = '';
    const ch = spawn(process.execPath, [path.join(__dirname, 'google-worker.js')], { env: process.env });
    const timer = setTimeout(() => ch.kill(), 90000);
    ch.stdout.on('data', d => { out += d; });
    ch.stderr.on('data', d => { errOut += d; });
    ch.on('error', () => {});
    ch.on('close', () => {
      clearTimeout(timer);
      try { cache.set(key, { t: Date.now(), data: parseRes(out, null, errOut) }); } catch (e) { /* read directly by the job */ }
      resolve();
    });
    ch.stdin.end(key);
  });
}
async function prefetch(keys) {
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_FILE || !keys || !keys.size) return 0;
  const list = [...keys];
  for (let i = 0; i < list.length; i += 4) await Promise.all(list.slice(i, i + 4).map(prefetchOne));
  return list.length;
}

const serialToDate = n => new CDate(Math.round((n - 25569) * 86400000) - OFF);

function RemoteSheet(book, title) { this.book = book; this.title = title; this.grid = null; this.changed = false; this.cleared = false; }
RemoteSheet.prototype = {
  _load() { if (!this.grid) this.grid = this.book._isNew(this.title) ? [] : (worker({ op: 'values', id: this.book.id, range: "'" + this.title.replace(/'/g, "''") + "'", serial: !!this.book.serialDates }) || []); return this.grid; },
  getName() { return this.title; },
  getLastRow() { const g = this._load(); let n = g.length; while (n > 0 && (!g[n - 1] || g[n - 1].every(v => v === '' || v == null))) n--; return n; },
  getLastColumn() { return Math.max(0, ...this._load().map(r => (r || []).length)); },
  getMaxRows() { return Math.max(1000, this._load().length); },
  getRange(r, c, nr, nc) {
    if (typeof r === 'string') {
      const m = /^([A-Z]+)(\d+)$/i.exec(r.trim());
      if (!m) return new RemoteRange(this, 1, 1, 1, 1, r);
      const col = m[1].toUpperCase().split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
      return new RemoteRange(this, +m[2], col, 1, 1, r);
    }
    return new RemoteRange(this, r, c, nr || 1, nc || 1);
  },
  clear() { this.grid = []; this.cleared = true; this.changed = true; this.book._dirty(); return this; },
  clearContents() { return this.clear(); },
  deleteRows(r, n) { this._load().splice(r - 1, n); this.cleared = true; this.changed = true; this.book._dirty(); },
  deleteRow(r) { this.deleteRows(r, 1); },
  setFrozenRows() {}, setColumnWidth() {}, setColumnWidths() {}, autoResizeColumns() {}, setTabColor() {}, getProtections() { return []; },
  protect() { const p = new Proxy(function () {}, { get: () => () => p }); return p; },
};
function RemoteRange(sh, r, c, nr, nc, a1) { Object.assign(this, { sh, r, c, nr, nc, a1 }); }
RemoteRange.prototype = {
  getValues() {
    const g = this.sh._load(), out = [];
    for (let i = 0; i < this.nr; i++) { const row = g[this.r - 1 + i] || [], o = []; for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v == null ? '' : v); } out.push(o); }
    return out;
  },
  getValue() {
    if (this.a1 && !this.sh.book._isNew(this.sh.title)) {   // one cell: ask for its real type, so a date stays a date
      const x = worker({ op: 'cell', id: this.sh.book.id, range: "'" + this.sh.title.replace(/'/g, "''") + "'!" + this.a1 });
      if (!x) return '';
      return x.date && typeof x.v === 'number' ? serialToDate(x.v) : x.v;
    }
    return this.getValues()[0][0];
  },
  setValues(v) {
    const g = this.sh._load();
    v.forEach((row, i) => { const k = this.r - 1 + i; g[k] = g[k] || []; row.forEach((x, j) => { g[k][this.c - 1 + j] = x; }); });
    for (let i = 0; i < g.length; i++) if (!g[i]) g[i] = [];
    this.sh.changed = true; this.sh.book._dirty();
    return this;
  },
  setValue(x) { return this.setValues([[x]]); },
  clearContent() { const g = this.sh._load(); for (let i = 0; i < this.nr; i++) { const row = g[this.r - 1 + i]; if (row) for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = ''; } this.sh.changed = true; this.sh.book._dirty(); return this; },
};
['setNumberFormat', 'setFontWeight', 'setBackground', 'setBackgrounds', 'setFontColor', 'setFontColors', 'setFormula', 'setHorizontalAlignment', 'setVerticalAlignment', 'setWrap', 'setFontSize', 'setBorder', 'merge', 'setNote', 'setFontStyle']
  .forEach(f => { RemoteRange.prototype[f] = function () { return this; }; });

function RemoteBook(id, meta) {
  this.id = id; this.name = meta.name; this.order = meta.sheets.slice(); this.sheets = {}; this.added = []; this.deleted = [];
  this.order.forEach(t => { this.sheets[t] = new RemoteSheet(this, t); });
}
RemoteBook.prototype = {
  _isNew(t) { return this.added.indexOf(t) >= 0; },
  _dirty() { pending.set(this.id, this); },
  getId() { return this.id; }, getName() { return this.name; }, getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; },
  getSheetByName(n) { return this.sheets[n] || null; },
  getSheets() { return this.order.map(t => this.sheets[t]); },
  insertSheet(n) { const s = new RemoteSheet(this, n); s.grid = []; this.sheets[n] = s; this.order.push(n); this.added.push(n); this.deleted = this.deleted.filter(x => x !== n); s.changed = true; this._dirty(); return s; },
  deleteSheet(s) { const t = s.title || s; delete this.sheets[t]; this.order = this.order.filter(x => x !== t); if (this._isNew(t)) this.added = this.added.filter(x => x !== t); else this.deleted.push(t); this._dirty(); },
  setSpreadsheetTimeZone() {},
  /** Server only (the FMS reader): date cells are read as day numbers instead of display text, whatever the sheet's locale. */
  withSerialDates() { this.serialDates = true; return this; },
};

function openById(id) {
  if (pending.has(id)) return pending.get(id);
  const meta = worker({ op: 'meta', id: String(id) });
  return new RemoteBook(String(id), meta);
}

const toCell = v => {
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return { date: v.getTime() + OFF };   // written as a real date in the sheet's IST
  return v;
};

/** Sends every buffered remote change (called once at the end of each server call). Errors are logged, never lost silently. */
function flush(log, isOriginal) {
  const books = [...pending.values()];
  pending.clear();
  for (const b of books) {
    if (isOriginal && isOriginal(b.id)) { log('error', 'Blocked: a write to the ORIGINAL sheet ' + b.id + ' was refused (originals are read-only).'); continue; }
    const tabs = b.order.filter(t => b.sheets[t].changed).map(t => ({ title: t, clear: true, values: b.sheets[t].grid.map(r => (r || []).map(toCell)) }));
    try { worker({ op: 'write', id: b.id, add: b.added, del: b.deleted, tabs }); }
    catch (e) { log('error', 'Live sheet write failed: ' + e.message); }
  }
}

module.exports = { openById, flush, setDateCtor, worker, record, prefetch };
