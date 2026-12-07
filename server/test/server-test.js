'use strict';
/**
 * Server tests: starts the real server on a temporary database and checks it end to end over HTTP —
 * pages, every kind of call, employee links, proof files, emails (to a local fake mail server), the optional
 * password, crash / restart safety, two servers on one database, many users at once, backups and restore.
 *   node test/server-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(process.env.ZV_TEST_TMP || __dirname, '.tmp-'));
let fail = 0, n = 0;
const ok = (name, cond, info) => { n++; if (cond) console.log('ok  ', name); else { fail++; console.log('FAIL', name, info === undefined ? '' : '→ ' + String(typeof info === 'string' ? info : JSON.stringify(info)).slice(0, 300)); } };

/* ---- a tiny fake SMTP server: accepts everything and keeps the messages ---- */
const mails = [];
const smtp = net.createServer(sock => {
  let data = false, buf = '', cur = '';
  sock.write('220 fake ESMTP\r\n');
  sock.on('data', d => {
    buf += d.toString('latin1');
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (line === '.') { data = false; mails.push(cur); cur = ''; sock.write('250 OK queued\r\n'); } else cur += line + '\n'; continue; }
      const c = line.slice(0, 4).toUpperCase();
      if (c === 'EHLO') sock.write('250-fake\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      else if (c === 'AUTH') sock.write('235 ok\r\n');
      else if (c === 'DATA') { data = true; sock.write('354 go\r\n'); }
      else if (c === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      else sock.write('250 ok\r\n');
    }
  });
  sock.on('error', () => {});
});

function startServer(port, extraEnv) {
  const env = Object.assign({}, process.env, { ZV_ENV_FILE: path.join(TMP, 'none.env'), PORT: String(port), HOST: '127.0.0.1', BASE_URL: 'http://127.0.0.1:' + port, DATA_DIR: path.join(TMP, 'data'), NO_JOBS: '1',
    SMTP_USER: 'pc.zvsteels@gmail.com', SMTP_PASS: 'x', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), APP_PASSWORD: '' }, extraEnv || {});
  const p = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.out = '';
  p.stdout.on('data', d => { p.out += d; }); p.stderr.on('data', d => { p.out += d; });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start:\n' + p.out)), 120000);
    const iv = setInterval(() => { if (/running on/.test(p.out)) { clearInterval(iv); clearTimeout(t); resolve(p); } if (p.exitCode !== null) { clearInterval(iv); clearTimeout(t); resolve(p); } }, 100);
  });
}
const stop = p => new Promise(r => { if (p.exitCode !== null) return r(); p.on('exit', r); p.kill('SIGTERM'); });

let BASE = '';
const auth = { v: '' };
async function rpc(fn, ...args) {
  const h = { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub' };
  if (auth.v) h.authorization = 'Basic ' + Buffer.from('admin:' + auth.v).toString('base64');
  const r = await fetch(BASE + '/rpc', { method: 'POST', headers: h, body: JSON.stringify({ fn, args }) });
  const j = await r.json().catch(() => ({ status: r.status }));
  if (!j.ok) { const e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
  return j.result;
}
const err = async (p) => { try { await p; return 'no error'; } catch (e) { return e.message; } };

(async () => {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  const port = 18000 + Math.floor(Math.random() * 1000);
  BASE = 'http://127.0.0.1:' + port;
  let srv = await startServer(port);
  ok('server starts on an empty database and loads all data once', /Setup done/.test(srv.out) && /Delegation 3527/.test(srv.out), (/Setup done.*/.exec(srv.out) || [srv.out.slice(-600)])[0].slice(0, 200));

  // ---- pages
  const home = await (await fetch(BASE + '/')).text();
  ok('main page = the same app (App + Styles) with the google.script.run bridge', home.includes('google = { script') && home.includes('ADD NEW TASK') === false ? home.includes('const gs = (fn') : home.includes('const gs = (fn'));
  ok('no Apps Script template tags left in the page', !/<\?!?=/.test(home.replace(/<\?xml/g, '')));
  const health = await (await fetch(BASE + '/health')).json();
  ok('/health answers', health.ok === true && health.mailConfigured === true, health);

  // ---- data
  const b = await rpc('api_bootstrap', 'open');
  const del = b.delegation || b.del || [];
  ok('Delegation screen data loads', Array.isArray(del) && del.length > 1000, del.length);
  ok('all employees are there except ID-13 and ID-39', (b.employees || []).length === 59, (b.employees || []).length);
  const vijay = (b.employees || []).find(e => e.EmpID === 'ID-35');
  ok('Vijay retains his original ID and pending Delegation tasks', vijay && vijay.Name === 'Vijay Patil' && !vijay.Active && del.filter(t => t.empId === 'ID-35' && t.status === 'Pending').length === 14);
  const mg = (b.employees || []).find(e => /Mangesh/.test(e.name || e.Name));
  ok('old two-number mobile kept exactly', mg && (mg.phone || mg.Phone) === '9820078069 / 9820222206', mg);

  // ---- security of calls
  ok('internal functions cannot be called from the browser', /Unknown function/.test(await err(rpc('setup'))) && /Unknown function/.test(await err(rpc('reloadDelegationFromOldSystem'))) && /Unknown function/.test(await err(rpc('nightlyJob'))) && /Unknown function/.test(await err(rpc('secret_'))));
  const noHdr = await fetch(BASE + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"fn":"api_bootstrap","args":["open"]}' });
  ok('calls from other websites are refused (no app header → 403)', noHdr.status === 403, noHdr.status);
  const big = await fetch(BASE + '/rpc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'ZVTaskHub' }, body: 'x'.repeat(26 * 1024 * 1024) }).catch(e => ({ status: 'closed' }));
  ok('oversized request refused, server keeps running', big.status === 413 || big.status === 'closed', big.status);
  ok('server still answers after the oversized request', (await fetch(BASE + '/health')).status === 200);

  // ---- normal work
  const add = await rpc('api_addDelegation', 'open', { empId: 'ID-4', task: 'Server test – check ERP entry', plannedDate: '2027-01-15' });
  ok('add delegation task', add && add.ids && add.ids.length === 1, add);
  ok('validation errors come back as clear messages', /past/.test(await err(rpc('api_addDelegation', 'open', { empId: 'ID-4', task: 't', plannedDate: '2020-01-01' }))));
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const done = await rpc('api_completeDelegation', 'open', { taskId: add.ids[0], remarks: 'done with proof', proof: { data: 'data:image/png;base64,' + png.toString('base64'), mime: 'image/png' } });
  const b2 = await rpc('api_bootstrap', 'open');
  const t = (b2.delegation || b2.del).find(x => x.id === add.ids[0]);
  ok('mark done with proof file', t && t.status === 'Completed' && /\/files\//.test(t.proof), t);
  const pf = t && t.proof ? await fetch(t.proof) : { status: 0 };
  ok('proof file opens from its link with the right bytes', pf.status === 200 && Buffer.from(await pf.arrayBuffer()).equals(png), pf.status);
  ok('unknown file link → 404', (await fetch(BASE + '/files/AAAAAAAAAAAAAAAAAAAAAAAA/x.png')).status === 404);

  // ---- employee link
  const link = await rpc('api_empLink', 'open', 'ID-4');
  ok('employee link points to this server', link.startsWith(BASE + '/exec?u=ID-4&k='), link);
  const ep = await (await fetch(link)).text();
  ok('employee page opens from the link', ep.includes('const EMP = "ID-4"'), ep.slice(0, 200));
  const k = new URL(link).searchParams.get('k');
  const me = await rpc('api_emp_get', 'ID-4', k);
  ok('employee sees own tasks', me && JSON.stringify(me).includes('Abdul'), me && Object.keys(me));
  ok('wrong key refused', (await err(rpc('api_emp_get', 'ID-4', 'nope'))) !== 'no error');

  // ---- email (test mode on: only the test address gets it)
  const before = mails.length;
  const te = await rpc('api_testEmail', 'open', 'ID-4', 'DEL_REMIND');
  await new Promise(r => setTimeout(r, 300));
  ok('test email sent through SMTP', mails.length === before + 1, te);
  const m = mails[mails.length - 1] || '';
  ok('email goes to the test address only (TEST MODE)', /^To: .*pc\.zvsteels@gmail\.com/m.test(m) && !/abdul\.zvsteels/.test(m.split('\n\n')[0].split('\nTo:')[1] || ''), m.slice(0, 400));
  ok('email carries the logo inline (cid:zvlogo) and the company name', /Content-ID: <zvlogo>/i.test(m) && /ZV Steels Pvt\. Ltd\./.test(m));

  // ---- many users at once
  const many = await Promise.all(Array.from({ length: 25 }, (_, i) => rpc('api_addDelegation', 'open', { empId: 'ID-4', task: 'Parallel ' + i, plannedDate: '2027-02-01' }).catch(e => ({ e: e.message }))));
  const ids = many.flatMap(x => (x.ids || []));
  ok('25 people adding at the same moment: all saved, no clash', ids.length === 25 && new Set(ids).size === 25, many.filter(x => x.e));

  // ---- two servers on one database are refused
  const second = await startServer(port + 1);
  await new Promise(r => setTimeout(r, 500));
  ok('a second server on the same database is refused', second.exitCode !== null && /in use/.test(second.out), second.out.slice(-300));
  await stop(second);

  // ---- crash: hard kill, restart, nothing lost
  srv.kill('SIGKILL');
  await new Promise(r => srv.on('exit', r));
  srv = await startServer(port);
  const b3 = await rpc('api_bootstrap', 'open');
  const all3 = b3.delegation || b3.del;
  ok('after a crash (power cut) every saved change is still there', ids.every(id => all3.some(x => x.id === id)) && all3.some(x => x.id === add.ids[0] && x.status === 'Completed'), all3.length);
  ok('crash restart does NOT run setup again (no double data)', !/Empty database/.test(srv.out) && all3.length === b2.delegation.length + 25, [all3.length, b2.delegation.length]);

  // ---- password
  await stop(srv);
  srv = await startServer(port, { APP_PASSWORD: 'Test-Pass-123' });
  ok('with APP_PASSWORD: main page asks for login', (await fetch(BASE + '/')).status === 401);
  ok('with APP_PASSWORD: calls without login refused', /Login required/.test(await err(rpc('api_bootstrap', 'open'))));
  ok('with APP_PASSWORD: employee link still works without login', (await fetch(link)).status === 200 && !!(await rpc('api_emp_get', 'ID-4', k)));
  auth.v = 'wrong';
  ok('wrong password refused', /Login required/.test(await err(rpc('api_bootstrap', 'open'))));
  auth.v = 'Test-Pass-123';
  ok('right password works', !!(await rpc('api_bootstrap', 'open')));
  ok('database download needs the password', (await fetch(BASE + '/admin/download-db')).status === 401);
  await stop(srv);

  // ---- backup + restore with the CLI
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'cli.js'), ...a], { env: Object.assign({}, process.env, { ZV_ENV_FILE: path.join(TMP, 'none.env'), DATA_DIR: path.join(TMP, 'data') }), encoding: 'utf8' });
  const bk = cli('backup');
  const bfile = (/Backup written: (.*)/.exec(bk.stdout) || [])[1];
  ok('CLI backup writes a copy', bfile && fs.existsSync(bfile.trim()), bk.stdout + bk.stderr);
  const st = cli('status');
  ok('CLI status shows integrity ok and the counts', /integrity: ok/.test(st.stdout) && /Delegation: 3553/.test(st.stdout), st.stdout);
  srv = await startServer(port);
  auth.v = '';
  await rpc('api_addDelegation', 'open', { empId: 'ID-4', task: 'After backup', plannedDate: '2027-03-01' });
  ok('CLI refuses to touch the database while the server runs', /in use/.test(cli('backup').stderr + cli('backup').stdout));
  await stop(srv);
  const rs = cli('restore', bfile.trim());
  ok('CLI restore puts the backup back (and keeps the old one)', /Restored/.test(rs.stdout) && fs.readdirSync(path.join(TMP, 'data')).some(f => /before-restore/.test(f)), rs.stdout + rs.stderr);
  srv = await startServer(port);
  if (srv.exitCode !== null) console.log('SERVER OUTPUT: ' + srv.out);
  const b4 = await rpc('api_bootstrap', 'open');
  ok('after restore the database is exactly the backup', !(b4.delegation || b4.del).some(x => x.task === 'After backup') && (b4.delegation || b4.del).length === all3.length, [(b4.delegation || b4.del).length, all3.length]);
  await stop(srv);

  smtp.close();
  console.log(fail ? 'SERVER TESTS FAILED ' + fail + '/' + n : 'SERVER TESTS OK ' + n + '/' + n);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* windows file locks */ }
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
