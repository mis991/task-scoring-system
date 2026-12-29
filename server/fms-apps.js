'use strict';
const fs = require('fs');
const path = require('path');
/**
 * Connected FMS web apps (Lovable / Emergent): each one has a read-only export endpoint
 *   GET <url>?from=YYYY-MM-DD&to=YYYY-MM-DD   header X-API-Key: <key>   →  { rows: [{ id, ref, step, doer, doer_email, planned_at, actual_at, status }] }
 * SCOT also sends its own Follow-up score beside the rows (asked 28 Dec 2026):
 *   scores: [{ doer, doer_email, week_start: 'YYYY-MM-DD' (Monday), score }], monthly_scores: [{ doer, doer_email, month: 'YYYY-MM', score }]
 * The URL and key live only in the server's .env file (FMS_APP_<ID>_URL / FMS_APP_<ID>_KEY): the key is never sent to the page.
 */
const APPS = [
  { id: 'PMS', name: 'PMS scoring report (Lovable)', hint: 'https://pmszvsteels.lovable.app/api/export/tasks' },
  { id: 'CRMS', name: 'CRMS (Emergent)', hint: 'https://crms-reporting.emergent.host/api/export/tasks' },
  { id: 'SCOT', name: 'SCOT (Emergent)', hint: 'https://sales-coordinator-1.emergent.host/api/export/tasks' },
  { id: 'ZVPMS', name: 'ZV Metal PMS (Emergent)', hint: 'https://zvmetal-pms.emergent.host/api/export/tasks' },
];

const SCORED = ['SCOT', 'CRMS', 'PMS'];   // apps whose rows feed the EM Score (Fms.gs FMS_APP_SOURCES); the others are connected but not scored yet

/**
 * Apps on this same server without an export link: the FMS bridge (deploy/fms-bridge, a root job every 5 minutes) reads them and leaves one file each,
 *   <FMS_BRIDGE_DIR>/<ID>.json = { at, rows } or { at, error }.   No file = bridge not installed: the app is simply not read.
 */
const LOCAL = ['INDUCTION', 'SYSFMS'];
const LOCAL_STALE_MS = 60 * 60000;

function readLocal(id, now) {
  let text;
  try { text = fs.readFileSync(path.join(process.env.FMS_BRIDGE_DIR || '/var/lib/zv-fms-bridge', id + '.json'), 'utf8'); }
  catch (e) { return e.code === 'ENOENT' ? null : { at: new Date(now).toISOString(), error: 'bridge file not readable (' + (e.code || e.message) + ')' }; }
  let j; try { j = JSON.parse(text); } catch (e) { j = {}; }
  const at = String(j.at || '');
  if (j.error) return { at, error: String(j.error) };
  if (!Array.isArray(j.rows)) return { at, error: 'the bridge file has no list of steps' };
  if (!(now - Date.parse(at) < LOCAL_STALE_MS)) return { at, error: 'the FMS bridge has not run since ' + (at || '?') };
  return { at, rows: j.rows };
}

function fmsApps({ writeEnv, log }) {
  const last = {};   // id → result of the last test read (in memory)
  const feeds = {};  // id → { at, rows } or { error } — what Fms.gs reads through fmsAppFeed_
  const urlOf = id => process.env['FMS_APP_' + id + '_URL'] || '';
  const keyOf = id => process.env['FMS_APP_' + id + '_KEY'] || '';
  const app = id => { const a = APPS.find(x => x.id === String(id || '').toUpperCase()); if (!a) throw new Error('Unknown app.'); return a; };
  const ymd = d => d.toISOString().slice(0, 10);

  const read = async (url, key, from, to) => (await readAll(url, key, from, to)).rows;
  async function readAll(url, key, from, to) {
    const u = new URL(url);
    u.searchParams.set('from', from); u.searchParams.set('to', to);
    let r;
    try { r = await fetch(u, { headers: { 'X-API-Key': key, accept: 'application/json', 'user-agent': 'ZV-Task-Hub' }, signal: AbortSignal.timeout(25000) }); }
    catch (e) { throw new Error('Could not reach the app (' + (e.name === 'TimeoutError' ? 'no answer in 25 seconds' : e.message) + ').'); }
    const text = await r.text();
    if (r.status === 401 || r.status === 403) throw new Error('The app refused the key (HTTP ' + r.status + '). Check the key is exactly the EXPORT_API_KEY set in that app.');
    if (!r.ok) throw new Error('The app answered HTTP ' + r.status + ': ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160));
    let j; try { j = JSON.parse(text); } catch (e) { throw new Error('The app did not answer with JSON (got: ' + text.replace(/\s+/g, ' ').slice(0, 80) + '…). Check the URL is the export endpoint.'); }
    const rows = Array.isArray(j) ? j : Array.isArray(j.rows) ? j.rows : null;
    if (!rows) throw new Error('The answer has no "rows" list.');
    const out = { rows };
    if (Array.isArray(j.scores)) { out.scores = j.scores; out.monthly = Array.isArray(j.monthly_scores) ? j.monthly_scores : []; }
    return out;
  }

  function summary(rows) {
    const need = ['doer', 'planned_at', 'actual_at'];
    const fields = [...new Set(rows.slice(0, 50).flatMap(r => Object.keys(r || {})))];
    const doers = {}; rows.forEach(r => { const d = String((r && r.doer) || '').trim() || '(no doer)'; doers[d] = (doers[d] || 0) + 1; });
    return {
      rows: rows.length, fields, missing: need.filter(f => !fields.includes(f)),
      done: rows.filter(r => r && r.actual_at).length,
      doers: Object.entries(doers).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([name, n]) => ({ name, n })),
      sample: rows.slice(0, 3),
    };
  }

  async function test(id, url, key) {
    const to = new Date(), from = new Date(Date.now() - 60 * 86400000);
    const rows = await read(url, key, ymd(from), ymd(to));
    return Object.assign({ at: new Date().toISOString(), from: ymd(from), to: ymd(to) }, summary(rows));
  }

  return {
    APPS,
    keyOf, urlOf,
    status: () => APPS.map(a => ({ id: a.id, name: a.name, hint: a.hint, url: urlOf(a.id), hasKey: !!keyOf(a.id), last: last[a.id] || null })),
    /** save URL (+ key) after a successful test read; an empty key keeps the saved one */
    async setup(u, f) {
      const a = app(f && f.id);
      let url = String((f && f.url) || '').trim();
      try { const x = new URL(url); if (x.protocol !== 'https:') throw 0; x.search = ''; x.hash = ''; url = x.toString(); }
      catch (e) { throw new Error('Paste the full https:// address of the export endpoint.'); }
      const key = String((f && f.key) || '').trim() || keyOf(a.id);
      if (!key) throw new Error('Paste the access key.');
      if (key.length < 8 || /\s/.test(key)) throw new Error('That does not look like an access key.');
      let res;
      try { res = await test(a.id, url, key); }
      catch (e) { last[a.id] = { at: new Date().toISOString(), error: e.message }; throw new Error(e.message + ' Nothing was saved.'); }
      writeEnv({ ['FMS_APP_' + a.id + '_URL']: url, ['FMS_APP_' + a.id + '_KEY']: key });
      process.env['FMS_APP_' + a.id + '_URL'] = url; process.env['FMS_APP_' + a.id + '_KEY'] = key;
      last[a.id] = res;
      log('info', 'FMS app ' + a.id + ' connected by ' + (u ? u.email : 'admin') + ' · ' + res.rows + ' rows');
      return res;
    },
    async retest(id) {
      const a = app(id);
      if (!urlOf(a.id) || !keyOf(a.id)) throw new Error('Not connected yet.');
      try { last[a.id] = await test(a.id, urlOf(a.id), keyOf(a.id)); }
      catch (e) { last[a.id] = { at: new Date().toISOString(), error: e.message }; }
      return last[a.id];
    },
    read: (id, from, to) => { const a = app(id); return read(urlOf(a.id), keyOf(a.id), from, to); },
    /** reads every scored app (from the 1st of last month − 7 days to tomorrow); a failed read keeps the error, Fms.gs then keeps its last good rows */
    async refreshFeeds() {
      for (const id of LOCAL) {
        const f = readLocal(id, Date.now());
        if (!f) { delete feeds[id]; continue; }
        feeds[id] = f;
        if (f.error) log('warn', 'FMS app ' + id + ': ' + f.error);
      }
      const now = new Date(Date.now() + 330 * 60000);
      const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1) - 7 * 86400000), to = new Date(now.getTime() + 86400000);
      for (const id of SCORED) {
        if (!urlOf(id) || !keyOf(id)) { delete feeds[id]; continue; }
        try { feeds[id] = Object.assign({ at: new Date().toISOString() }, await readAll(urlOf(id), keyOf(id), ymd(from), ymd(to))); }
        catch (e) { feeds[id] = { at: new Date().toISOString(), error: e.message }; log('warn', 'FMS app ' + id + ': ' + e.message); }
      }
    },
    feed: id => feeds[String(id || '').toUpperCase()] || null,
  };
}

module.exports = { fmsApps, APPS, readLocal };
