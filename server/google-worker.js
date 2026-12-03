'use strict';
// One Google Sheets API request (service-account auth, no extra packages). Input JSON on stdin, output {"ok":..} on stdout.
const fs = require('fs');
const crypto = require('crypto');

async function token() {
  const key = JSON.parse(fs.readFileSync(process.env.GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'RS256', typ: 'JWT' });
  const body = b64({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3000 });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), key.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + head + '.' + body + '.' + sig });
  const j = await r.json();
  if (!j.access_token) throw new Error('Google login of the service account failed: ' + JSON.stringify(j).slice(0, 200));
  return j.access_token;
}

async function api(tok, method, url, body) {
  const r = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + url, { method, headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = (j.error && j.error.message) || ('HTTP ' + r.status);
    throw new Error(r.status === 404 ? 'Requested entity was not found. ' + m : r.status === 403 ? 'The caller does not have permission (' + m + ')' : m);
  }
  return j;
}

const cellData = v => {
  if (v && typeof v === 'object' && 'date' in v) return { userEnteredValue: { numberValue: v.date / 86400000 + 25569 }, userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'dd/MM/yyyy HH:mm' } } };
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  return { userEnteredValue: { stringValue: String(v) } };
};

(async () => {
  let input = '';
  for await (const d of process.stdin) input += d;
  const q = JSON.parse(input);
  const tok = await token();
  const id = encodeURIComponent(q.id);
  let data = null;
  if (q.op === 'meta') {
    const j = await api(tok, 'GET', id + '?fields=properties.title,sheets.properties(title,sheetId)');
    data = { name: j.properties.title, sheets: j.sheets.map(s => s.properties.title) };
  } else if (q.op === 'values') {
    const j = await api(tok, 'GET', id + '/values/' + encodeURIComponent(q.range) + '?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=' + (q.serial ? 'SERIAL_NUMBER' : 'FORMATTED_STRING'));   // serial: date cells come back as day numbers (no d/m vs m/d guessing)
    data = j.values || [];
  } else if (q.op === 'cell') {
    const j = await api(tok, 'GET', id + '?includeGridData=true&ranges=' + encodeURIComponent(q.range) + '&fields=sheets.data.rowData.values(effectiveValue,effectiveFormat.numberFormat.type)');
    const c = (((((j.sheets || [])[0] || {}).data || [])[0] || {}).rowData || [])[0];
    const v = c && c.values && c.values[0];
    if (v && v.effectiveValue) {
      const ev = v.effectiveValue, t = v.effectiveFormat && v.effectiveFormat.numberFormat && v.effectiveFormat.numberFormat.type;
      data = { v: 'numberValue' in ev ? ev.numberValue : 'stringValue' in ev ? ev.stringValue : 'boolValue' in ev ? ev.boolValue : '', date: t === 'DATE' || t === 'DATE_TIME' };
    }
  } else if (q.op === 'write') {
    let meta = await api(tok, 'GET', id + '?fields=sheets.properties(title,sheetId)');
    const sid = () => Object.fromEntries(meta.sheets.map(s => [s.properties.title, s.properties.sheetId]));
    const reqs = [];
    q.add.forEach(t => { if (!(t in sid())) reqs.push({ addSheet: { properties: { title: t } } }); });
    if (reqs.length) { await api(tok, 'POST', id + ':batchUpdate', { requests: reqs }); meta = await api(tok, 'GET', id + '?fields=sheets.properties(title,sheetId)'); }
    const ids = sid(), up = [];
    q.tabs.forEach(t => {
      if (!(t.title in ids)) return;
      up.push({ updateCells: { range: { sheetId: ids[t.title] }, fields: 'userEnteredValue' } });   // clear old values
      if (t.values.length) up.push({ updateCells: { start: { sheetId: ids[t.title], rowIndex: 0, columnIndex: 0 }, fields: 'userEnteredValue,userEnteredFormat.numberFormat', rows: t.values.map(r => ({ values: r.map(cellData) })) } });
    });
    q.del.forEach(t => { if (t in ids) up.push({ deleteSheet: { sheetId: ids[t] } }); });
    if (up.length) await api(tok, 'POST', id + ':batchUpdate', { requests: up });
    data = true;
  } else throw new Error('unknown op');
  process.stdout.write(JSON.stringify({ ok: true, data }) + '\n');
})().catch(e => { process.stdout.write(JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 500) }) + '\n'); });
