'use strict';
/**
 * FMS bridge: two FMS apps run as containers on the same server and have no export link of their own —
 *   INDUCTION  induction-fms (SQLite)          joinees × 6 steps, deadline = start + 48 h
 *   SYSFMS     system-creation-fms (Postgres)  requests × 6 steps, dates and doers worked out by that app's own code
 * This job (root, every 5 minutes: zv-fms-bridge.timer) READS them inside their own containers and writes one file per app for the Task Hub:
 *   /var/lib/zv-fms-bridge/<ID>.json = { at, rows: [{ id, ref, step, doer, planned_at, actual_at, status }] }  or  { at, error }
 * Nothing in either app is changed. server/fms-apps.js picks the files up. Phone numbers are never read out.
 * Installed as root-owned files (install.sh), never run from the app's folder: the app's user must not be able to change what root runs.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const OUT = process.env.FMS_BRIDGE_DIR || '/var/lib/zv-fms-bridge';

/* ---------- run inside the containers ---------- */
const INDUCTION = `
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const db = new DatabaseSync(process.env.INDUCTION_DB, { readOnly: true });
const STEPS = ['Offer letter confirmation', 'Call 1 day before joining', 'Orientation & induction', 'Documentation', 'Email ID, card & device', 'Welcome email'];
const DOER = { zv: 'HR (ZV Office)', alco: 'HR (Alco Office)' };   // RocketCorp: nobody named yet, not read
const SLA = 48 * 3600e3, rows = [];
for (const o of db.prepare('SELECT id, data FROM offices').all()) {
  if (!DOER[o.id]) continue;
  for (const e of JSON.parse(o.data)) {
    if (e.offer !== 'yes' || !e.start) continue;   // same rule as the app's own score
    if (!Array.isArray(e.steps) || e.steps.length !== STEPS.length) throw new Error('the app changed its steps');
    e.steps.forEach((t, i) => rows.push({ id: o.id + ':' + e.id + ':' + (i + 1), ref: e.name, step: STEPS[i], doer: DOER[o.id],
      planned_at: new Date(e.start + SLA).toISOString(), actual_at: t ? new Date(t).toISOString() : null, status: t ? 'done' : 'pending' }));
  }
}
console.log(JSON.stringify(rows));`;

const SYSFMS = `
import { isNull } from 'drizzle-orm';
import { STEP_INFO, computeTimeline, todayIn } from '@fms/core';
import { createDb } from '/app/apps/server/dist/db/client.js';
import { requests } from '/app/apps/server/dist/db/schema.js';
import { calendarOf, doerName, effectiveDoer, getSettings, loadChildren, toFlow, userNames } from '/app/apps/server/dist/services/views.js';
const { db, sql } = createDb(process.env.DATABASE_URL, { max: 1 });
try {
  const rows = await db.transaction(async q => {
    const out = [], s = await getSettings(q), names = await userNames(q), cal = calendarOf(s), today = todayIn(process.env.APP_TIMEZONE || 'Asia/Kolkata');
    const all = (await q.select().from(requests).where(isNull(requests.deletedAt))).filter(r => !r.isSample);
    const { stepsBy, pausesBy } = await loadChildren(q, all.map(r => r.id));
    for (const r of all) {
      const t = computeTimeline(toFlow(r, stepsBy.get(r.id) ?? [], pausesBy.get(r.id) ?? [], s.tat), today, cal);
      for (const x of t.steps) {
        if (!x.planned || (!x.actual && !(r.status === 'Active' && x.index === t.current))) continue;   // done steps + the step that is open now
        // the app works in whole days: due until the end of the planned day. On time by its calendar (Sunday / holiday after the planned day) = on time here too
        const done = x.actual && (x.state === 'ok' && x.actual > x.planned ? x.planned : x.actual);
        out.push({ id: r.code + ':' + x.key, ref: r.code + ' · ' + r.name, step: STEP_INFO[x.key].name, doer: doerName(effectiveDoer(r, x.key, s), r, names),
          planned_at: x.planned + 'T23:59:00+05:30', actual_at: done ? done + 'T12:00:00+05:30' : null, status: x.actual ? 'done' : 'pending' });
      }
    }
    return out;
  }, { accessMode: 'read only' });
  console.log(JSON.stringify(rows));
} finally { await sql.end(); }`;

const APPS = [
  { id: 'INDUCTION', container: 'induction-fms-induction-1', user: '1000', code: INDUCTION },
  { id: 'SYSFMS', container: 'fms-app-1', user: 'node', code: SYSFMS },
];

function check(rows) {
  if (!Array.isArray(rows)) throw new Error('no list of steps came back');
  const ids = new Set();
  rows.forEach(r => {
    if (!r || !r.id || !r.step || isNaN(Date.parse(r.planned_at)) || (r.actual_at && isNaN(Date.parse(r.actual_at)))) throw new Error('a step without id, name or planned date');
    if (ids.has(r.id)) throw new Error('the same step twice: ' + r.id);
    ids.add(r.id);
  });
  return rows;
}

function save(id, data) {
  const f = path.join(OUT, id + '.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(data), { mode: 0o640 });
  fs.renameSync(f + '.tmp', f);
}

if (require.main === module) {
  let bad = 0;
  for (const a of APPS) {
    const at = new Date().toISOString();
    try {
      const out = execFileSync('docker', ['exec', '-i', '-u', a.user, a.container, 'node', '--no-warnings', '--input-type=module', '-'], { input: a.code, timeout: 60000, maxBuffer: 32 << 20, stdio: ['pipe', 'pipe', 'pipe'] });
      const rows = check(JSON.parse(String(out)));
      save(a.id, { at, rows });
      console.log(a.id + ': ' + rows.length + ' steps');
    } catch (e) {
      bad = 1;
      const why = String((e.stderr && String(e.stderr).trim().split('\n').find(l => /Error/.test(l))) || e.message).replace(/\w+:\/\/\S+/g, '(address)').slice(0, 200);
      save(a.id, { at, error: 'could not read the app: ' + why });
      console.error(a.id + ': ' + why);
    }
  }
  process.exitCode = bad;
}

module.exports = { APPS, check };
