'use strict';
/**
 * ZV Task Hub — server (Node.js + SQLite). Same app, same screens, same rules as the Google Apps Script version:
 * the code in ../src is loaded unchanged (gas.js) and the browser pages are the same files.
 *
 *   node server.js             start (reads .env next to this file)
 *   node cli.js <command>      setup / reload / backup / status … (see cli.js)
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const cfg = require('./config');
const { Store } = require('./store');
const { createRuntime } = require('./gas');

/* ---------------- logging ---------------- */
fs.mkdirSync(cfg.LOG_DIR, { recursive: true });
function log(level, msg) {
  const line = new Date().toISOString() + ' ' + level.toUpperCase() + ' ' + String(msg).replace(/\s+$/, '') + '\n';
  if (level === 'error') process.stderr.write(line); else process.stdout.write(line);
  try { fs.appendFileSync(path.join(cfg.LOG_DIR, 'server-' + new Date().toISOString().slice(0, 7) + '.log'), line); } catch (e) { /* disk full etc. */ }
}
process.on('uncaughtException', e => log('error', 'uncaught: ' + (e && e.stack || e)));
process.on('unhandledRejection', e => log('error', 'unhandled: ' + (e && e.stack || e)));

/* ---------------- database + app code ---------------- */
try { require('./pidlock').acquire(cfg.DATA_DIR, 'server'); } catch (e) { log('error', e.message); process.exit(1); }
const store = new Store(cfg.DB_FILE);
const check = store.integrity();
if (check !== 'ok') { log('error', 'DATABASE INTEGRITY CHECK FAILED: ' + check + ' — restore the newest backup (README → Restore).'); process.exit(1); }
const rt = createRuntime({ store, srcDir: cfg.SRC_DIR, filesDir: cfg.FILES_DIR, baseUrl: cfg.BASE_URL, log });
const props = rt.ctx.PropertiesService.getScriptProperties();
const { Auth, loginPage, setupPage, setPasswordPage } = require('./auth');
const auth = new Auth(store.db, { secure: /^https:/i.test(cfg.BASE_URL) });
const { helpDesk, escape: escapeHelp, maxAttachmentEncoded } = require('./help-desk');
const help = helpDesk(store, { recipient: () => props.getProperty('HELPDESK_EMAIL') });
const mail = require('./mail');

if (!rt.sheetNames().includes('Employees')) {
  log('info', 'Empty database → running setup (loads all employees, checklist, history and delegation data once)…');
  rt.call('setup', []);
  log('info', 'Setup done: ' + rt.sheetNames().map(n => n + ' ' + Math.max(0, rt.ctx.SpreadsheetApp.getActive().getSheetByName(n).getLastRow() - 1)).join(' · '));
}
props.setProperty('WEBAPP_URL', cfg.BASE_URL + '/exec');
rt.commit();

/* ---------------- one call at a time (same as Apps Script's lock, but never "busy") ---------------- */
let busy = false;
const waiting = [];
function run(fn, args) {
  return new Promise((resolve, reject) => {
    waiting.push({ fn, args, resolve, reject });
    pump();
  });
}
function pump() {
  if (busy || !waiting.length) return;
  busy = true;
  const job = waiting.shift();
  setImmediate(() => {
    const t0 = Date.now();
    try { job.resolve(rt.call(job.fn, job.args)); }
    catch (e) { job.reject(e); }
    finally {
      const ms = Date.now() - t0;
      if (ms > 5000) log('warn', job.fn + ' took ' + ms + ' ms');
      busy = false; pump();
    }
  });
}

const lg = require('./logins').logins({ db: store.db, auth, rt, run, baseUrl: cfg.BASE_URL, log });

/* ---------------- admin calls that live in the server, not in the Apps Script code (Settings → Logins, Help Desk, email account) ---------------- */
const hasMail = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS);
const canEditMail = u => !!u && (u.role === 'director' || u.role === 'hr');
function mailStatus(u) {
  const db = store.db;
  return {
    configured: hasMail(), user: process.env.SMTP_USER || '', host: process.env.SMTP_HOST || 'smtp.gmail.com', port: Number(process.env.SMTP_PORT || 465),
    limit: Number(process.env.MAIL_DAILY_LIMIT || 400), remaining: mail.remainingQuota(store), sentToday: store.mailsSentSince(new Date(Date.now() - 86400000).toISOString()),
    lastOk: db.prepare('SELECT at, rcpt, subject FROM mail_log WHERE ok = 1 ORDER BY id DESC LIMIT 1').get() || null,
    lastFail: db.prepare('SELECT at, rcpt, subject, error FROM mail_log WHERE ok = 0 ORDER BY id DESC LIMIT 1').get() || null,
    canEdit: canEditMail(u),
  };
}
/** writes KEY=value lines into the .env file (keeps every other line); the file stays readable only by the app */
function writeEnv(updates) {
  let lines = fs.existsSync(cfg.ENV_FILE) ? fs.readFileSync(cfg.ENV_FILE, 'utf8').split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(updates)) {
    const i = lines.findIndex(l => new RegExp('^\\s*' + k + '\\s*=').test(l));
    if (i >= 0) lines[i] = k + '=' + v; else lines.splice(lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length, 0, k + '=' + v);
  }
  const tmp = cfg.ENV_FILE + '.tmp';
  fs.writeFileSync(tmp, lines.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
  fs.renameSync(tmp, cfg.ENV_FILE);
}
function testMail(to, why) {
  mail.send(store, { to, subject: 'ZV Task Hub — email is working', name: 'ZV Steels Pvt. Ltd. · PC Team',
    body: 'This is a test email from the ZV Task Hub (' + why + ').\n\nIf you can read this, the app can send emails.\n\n' + cfg.BASE_URL,
    htmlBody: '<div style="font:15px Arial,sans-serif;color:#212121;max-width:560px"><p>This is a test email from the <b>ZV Task Hub</b> (' + escapeHelp(why) + ').</p><p>If you can read this, the app can send emails.</p><p style="color:#757575">' + escapeHelp(cfg.BASE_URL) + '</p></div>' });
}
const fmsApps = require('./fms-apps').fmsApps({ writeEnv, log });
rt.ctx.fmsAppFeed_ = id => fmsApps.feed(id);   // Fms.gs reads the web-app FMS rows through this
/** EM Score of a period exactly as the app shows it: a saved reference report wins when it covers the same dates. */
function withReference(out, key) {
  const ref = references[key];
  if (!ref || ref.period.from !== out.period.from || ref.period.to !== out.period.to) return out;
  const names = new Map(out.rows.map(row => [row.empId, row.name]));   // a name corrected later is shown in the saved report too
  const r = { ...ref, sheetUrl: out.sheetUrl, reference: true };
  r.rows = r.rows.map(row => rt.ctx.applyEmScoreExclusions_(Object.assign(structuredClone(row), names.has(row.empId) ? { name: names.get(row.empId) } : {})));
  return r;
}
const EM_KEYS = ['last', 'week', 'month', 'lastMonth'];
const scoreAll = require('./score-mail').scoreMail({ run, log, remaining: () => mail.remainingQuota(store),
  period: async key => {
    if (!EM_KEYS.includes(key)) throw new Error('Choose Last Week, This Week, This Month or Last Month.');
    return withReference(await run('api_emScore', [null, key]), key);
  } });
const SRV = {
  /** EM Score → "Send score mail to all employees": who would get it · start · progress */
  api_emScoreMailAllInfo: (u, key) => scoreAll.info(key),
  api_emScoreMailAll: (u, key, empIds) => scoreAll.start(key, empIds, u ? (u.name || u.email) : 'App'),
  api_emScoreMailAllStatus: () => scoreAll.status(),
  api_emScoreMailLog: (u, empId) => run('emScoreMailLog_', [String(empId)]),
  /** EM Score → person → "Send Score Email". opts.send false = preview (+ the log), true = send now and log it. */
  api_emScoreMail: async (u, key, empId, opts) => {
    if (!EM_KEYS.includes(key)) throw new Error('Choose Last Week, This Week, This Month or Last Month.');
    const r = withReference(await run('api_emScore', [null, key]), key);
    const x = r.rows.find(row => row.empId === String(empId));
    return run('emScoreMail_', [r.period, x, { send: !!(opts && opts.send), by: u ? (u.name || u.email) : 'App' }]);
  },
  /** EM Score → "Mail to Director": one email with the ticked employees' scores. opts = { send, to }; send false = preview (+ the log). */
  api_emDirectorMail: async (u, key, empIds, opts) => {
    if (!EM_KEYS.includes(key)) throw new Error('Choose Last Week, This Week, This Month or Last Month.');
    const r = withReference(await run('api_emScore', [null, key]), key);
    const want = new Set((Array.isArray(empIds) ? empIds : []).map(String));
    const rows = r.rows.filter(row => want.has(String(row.empId)));
    return run('emDirectorMail_', [r.period, rows, { send: !!(opts && opts.send), to: String((opts && opts.to) || ''), by: u ? (u.name || u.email) : 'App' }]);
  },
  api_emDirectorInfo: async () => ({ to: await run('getSetting_', ['DIRECTOR_EMAIL', 'zam@zvsteels.com']), log: await run('emScoreMailLog_', ['DIRECTOR']) }),
  api_fmsApps: u => ({ apps: fmsApps.status(), canEdit: canEditMail(u) }),
  api_fmsAppSetup: async (u, f) => {
    if (!canEditMail(u)) throw new Error('Only the Director or HR can connect an FMS app.');
    return fmsApps.setup(u, f);
  },
  api_fmsAppTest: (u, id) => fmsApps.retest(id),
  api_logins: () => {
    let testMode = false; try { testMode = !!rt.ctx.testMode_(); } catch (e) { testMode = true; }
    return { rows: lg.list(), job: lg.status(), targets: lg.sendAllTargets().length, testMode, mail: hasMail(), linkDays: lg.LINK_DAYS };
  },
  api_loginSend: (u, empId) => lg.send(empId, u ? u.email : 'admin'),
  api_loginLink: (u, empId) => { const r = lg.create(empId, u ? u.email : 'admin'); return { link: r.link, username: r.username, expires: r.expires, name: r.emp.Name }; },
  api_loginSendAll: u => lg.sendAll(u ? u.email : 'admin'),
  api_loginStatus: () => lg.status(),
  api_loginActive: (u, empId, on) => { lg.setActive(empId, on); return true; },
  api_helpTickets: () => ({ rows: help.list(), recipient: help.recipient(), mail: hasMail() }),
  api_helpResend: (u, id) => help.resend(id),
  api_mailStatus: u => mailStatus(u),
  api_mailSetup: (u, f) => {
    if (!canEditMail(u)) throw new Error('Only the Director or HR can change the email account.');
    const user = String((f && f.user) || '').trim().toLowerCase(), pass = String((f && f.pass) || '').replace(/\s+/g, '');
    if (!rt.ctx.isEmail_(user)) throw new Error('Enter the Gmail address the app sends from.');
    if (!/^[A-Za-z0-9]{8,64}$/.test(pass)) throw new Error('Paste the 16-letter Gmail App Password (spaces are fine).');
    const old = { SMTP_USER: process.env.SMTP_USER, SMTP_PASS: process.env.SMTP_PASS };
    process.env.SMTP_USER = user; process.env.SMTP_PASS = pass;
    try { testMail(user, 'email account saved by ' + u.name); }
    catch (e) {
      for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
      throw new Error('Gmail did not accept this address and App Password, so nothing was saved. ' + e.message.replace(/^Email could not be sent:\s*/, ''));
    }
    writeEnv({ SMTP_USER: user, SMTP_PASS: pass });
    log('info', 'email account set to ' + user + ' by ' + u.email);
    return mailStatus(u);
  },
  api_mailTest: (u, to) => {
    to = String(to || '').trim();
    if (!rt.ctx.isEmail_(to)) throw new Error('Enter a valid email address.');
    testMail(to, 'sent by ' + (u ? u.name : 'admin'));
    return mailStatus(u);
  },
};

/* ---------------- pages ---------------- */
const readSrc = f => fs.readFileSync(path.join(cfg.SRC_DIR, f), 'utf8');
const google = require('./google');
const CLIENT_SHIM = fs.readFileSync(path.join(__dirname, 'client-shim.js'), 'utf8');
const jsStr = v => JSON.stringify(String(v)).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
function render(file, vars, title) {
  let html = readSrc(file + '.html');
  html = html.replace(/<\?!=\s*include_\('([A-Za-z]+)'\);?\s*\?>/g, (m, f) => readSrc(f + '.html'));
  html = html.replace(/<\?=\s*([A-Za-z_]+)\s*\?>/g, (m, k) => jsStr(vars[k] == null ? '' : vars[k]));
  const head = '<title>' + title.replace(/</g, '&lt;') + '</title>\n<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">\n<script>' + CLIENT_SHIM + '</script>\n';
  return html.replace(/<head>/i, '<head>\n' + head).replace(/<base target="_top">/i, '');
}

/* ---------------- access ---------------- */
// Accounts exist (node cli.js user-add) = sign in with email + password; only roles with app access open the app.
// No account yet: the old rules — no APP_PASSWORD = open app; APP_PASSWORD = browser asks for it (username: admin).
// Employee links (?u=&k=) never need a sign-in.
function authorized(req) {
  if (auth.enabled()) { const u = auth.user(req); return !!(u && u.app); }
  if (!cfg.APP_PASSWORD) return true;
  const h = String(req.headers.authorization || '');
  if (!h.startsWith('Basic ')) return false;
  const [u, p] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(/:(.*)/s);
  const a = Buffer.from(String(p || '')), b = Buffer.from(cfg.APP_PASSWORD);
  return u === 'admin' && a.length === b.length && crypto.timingSafeEqual(a, b);
}
function askLogin(res) {
  if (auth.enabled()) {
    const u = auth.user(res.req);
    return send(res, 302, 'text/plain', '', { location: u ? '/workspace' : '/login?next=' + encodeURIComponent(res.req.url) });
  }
  res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="ZV Task Hub", charset="UTF-8"', 'content-type': 'text/plain' });
  res.end('Login required');
}

/** who is signed in + Sign out, bottom-left of the main app */
function userChip(u) {
  const e = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return '<div id="zvMe" style="position:fixed;left:12px;bottom:12px;z-index:50;background:#fff;border:1px solid #E3DDEE;border-radius:20px;padding:6px 12px;font:13px Roboto,system-ui,Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.08)" title="' + e(u.email) + '">' +
    e(u.name) + ' · ' + e(u.roleLabel) + ' · <a href="/help-desk">Help Desk</a> · <a href="/logout" style="color:#6A1B9A;font-weight:600;text-decoration:none">Sign out</a></div>';
}
const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' };
const zlib = require('zlib');
function send(res, code, type, body, extra) {
  const h = Object.assign({ 'content-type': type, 'cache-control': 'no-store', vary: 'Accept-Encoding' }, SEC, extra || {});
  const buf = Buffer.from(body);
  if (buf.length > 2048 && /gzip/.test(String(res.req.headers['accept-encoding'] || ''))) {
    const z = zlib.gzipSync(buf, { level: 6 });
    h['content-encoding'] = 'gzip'; h['content-length'] = z.length;
    res.writeHead(code, h); return res.end(z);
  }
  h['content-length'] = buf.length;
  res.writeHead(code, h); res.end(buf);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on('data', c => { n += c.length; if (n > limit) { reject(Object.assign(new Error('Request is too large.'), { code: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

const EMP_FNS = new Set(['api_emp_get', 'api_emp_done']);
const referenceFile = path.join(cfg.DATA_DIR, 'saved-em-reports.json');
const references = fs.existsSync(referenceFile) ? JSON.parse(fs.readFileSync(referenceFile, 'utf8')) : {};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/health') {
      return send(res, 200, 'application/json', JSON.stringify({ ok: true, queue: waiting.length, time: new Date().toISOString(), mailConfigured: !!(process.env.SMTP_USER && process.env.SMTP_PASS) }));
    }
    if (p === '/login' && auth.enabled()) {
      const safeNext = n => /^\/(?!\/)[^\s\\]*$/.test(String(n || '')) ? n : '/';
      if (req.method === 'GET') return auth.user(req) ? send(res, 302, 'text/plain', '', { location: safeNext(url.searchParams.get('next')) }) : send(res, 200, 'text/html; charset=utf-8', loginPage({ next: url.searchParams.get('next') }));
      if (req.method === 'POST') {
        const f = new URLSearchParams(await readBody(req, 8192));
        try {
          const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
          const r = auth.login(f.get('email'), f.get('password'), ip);
          log('info', 'sign-in ' + r.user.email + ' (' + r.user.role + ')');
          return send(res, 303, 'text/plain', '', { location: r.user.app ? safeNext(f.get('next')) : '/workspace', 'set-cookie': auth.setCookie(r.token) });
        } catch (e) { return send(res, 401, 'text/html; charset=utf-8', loginPage({ error: e.message, email: f.get('email'), next: f.get('next') })); }
      }
    }
    if (p === '/setup') {   // first account only: while none exists, and only from this computer (not through a proxy)
      const local = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '') && !req.headers['x-forwarded-for'];
      if (auth.enabled() || !local) return send(res, 404, 'text/plain', 'Not found');
      if (req.method === 'GET') return send(res, 200, 'text/html; charset=utf-8', setupPage({}));
      if (req.method === 'POST') {
        const f = new URLSearchParams(await readBody(req, 8192));
        try {
          if (f.get('password') !== f.get('password2')) throw new Error('The two passwords are not the same.');
          const u = auth.addUser({ email: f.get('username'), name: f.get('name'), role: 'director', password: f.get('password') });
          log('info', 'first account made: ' + u + ' (director) — sign-in is now on');
          return send(res, 303, 'text/plain', '', { location: '/login' });
        } catch (e) { return send(res, 400, 'text/html; charset=utf-8', setupPage({ error: e.message, username: f.get('username'), name: f.get('name') })); }
      }
    }
    if (p === '/set-password' && (req.method === 'GET' || req.method === 'POST')) {
      const html = (code, o) => send(res, code, 'text/html; charset=utf-8', setPasswordPage(o), { 'Referrer-Policy': 'no-referrer' });
      if (req.method === 'GET') {
        const t = url.searchParams.get('t') || '';
        try { return html(200, Object.assign({ token: t }, lg.peek(t))); } catch (e) { return html(400, { bad: e.message }); }
      }
      const f = new URLSearchParams(await readBody(req, 8192));
      const t = f.get('t') || '';
      let who;
      try { who = lg.peek(t); } catch (e) { return html(400, { bad: e.message }); }
      try {
        const r = lg.use(t, f.get('password') || '', f.get('password2') || '');
        return send(res, 303, 'text/plain', '', { location: r.user.app ? '/' : '/workspace', 'set-cookie': auth.setCookie(r.token) });
      } catch (e) { return html(400, Object.assign({ token: t, error: e.message }, who)); }
    }
    if (req.method === 'GET' && p === '/admin/help-file') {
      if (!authorized(req)) return askLogin(res);
      const f = help.file(url.searchParams.get('id'));
      if (!f) return send(res, 404, 'text/plain', 'File not found');
      res.writeHead(200, Object.assign({ 'content-type': f.mime, 'content-length': f.bytes.length, 'content-disposition': 'inline; filename="help-desk.' + f.type + '"', 'cache-control': 'private, no-store' }, SEC));
      return res.end(f.bytes);
    }
    if (p === '/logout') { auth.logout(req); return send(res, 303, 'text/plain', '', { location: auth.enabled() ? '/login' : '/', 'set-cookie': auth.clearCookie() }); }
    if (req.method === 'GET' && p === '/me') { const u = auth.user(req); return send(res, 200, 'application/json', JSON.stringify(u ? { user: u } : { user: null, accounts: auth.enabled() })); }
    if (p === '/help-desk' && (req.method === 'GET' || req.method === 'POST')) {
      const user = auth.user(req);
      if (!user) return req.method === 'GET' ? askLogin(res) : send(res, 401, 'application/json', JSON.stringify({ error: 'Sign in first.' }));
      const employee = user.role === 'employee' ? rt.ctx.getEmployee_(user.empId) : null;
      if (!user.app && (!employee || !rt.ctx.isActive_(employee))) return send(res, 403, 'text/plain', 'Your profile is inactive.');
      if (req.method === 'GET') {
        const departments=company=>rt.ctx.helpDeskDepartments_(company).map(name => '<option>'+escapeHelp(name)+'</option>').join('');
        const html=readSrc('HelpDesk.html').replace(/\{\{(NAME|ZV_DEPARTMENTS|ALCO_DEPARTMENTS|BACK)\}\}/g,(match,key)=>{
          if (key==='ZV_DEPARTMENTS' || key==='ALCO_DEPARTMENTS') return departments(key.split('_')[0]);
          return escapeHelp({ NAME:employee?.Name || user.name, BACK:user.app ? '/' : '/workspace' }[key]);
        });
        return send(res, 200, 'text/html; charset=utf-8', html);
      }
      if (req.headers['x-requested-with'] !== 'ZVTaskHub') return send(res, 403, 'text/plain', 'Forbidden');
      const raw=await readBody(req, maxAttachmentEncoded + 32768);
      try {
        return send(res, 201, 'application/json', JSON.stringify(help.submit(user, JSON.parse(raw))));
      } catch (error) {
        if (!/^(Please |Choose |Select )/.test(error.message)) {
          log('error','Help Desk submission failed');
          return send(res, 400, 'application/json', JSON.stringify({ error: 'Could not save this request. Please check the form and try again.' }));
        }
        return send(res, 422, 'application/json', JSON.stringify({ error:error.message }));
      }
    }
    if (req.method === 'GET' && p === '/workspace') {
      const user = auth.user(req);
      if (!user || user.role !== 'employee') return send(res, 302, 'text/plain', '', { location: user ? '/' : '/login' });
      return send(res, 200, 'text/html; charset=utf-8', readSrc('Workspace.html'));
    }
    if (req.method === 'POST' && p === '/workspace/api') {
      const user = auth.user(req);
      if (!user || user.role !== 'employee') return send(res, 401, 'application/json', JSON.stringify({ error: 'Sign in to view your workspace.' }));
      if (req.headers['x-requested-with'] !== 'ZVTaskHub') return send(res, 403, 'text/plain', 'Forbidden');
      const input = JSON.parse(await readBody(req, cfg.MAX_BODY));   // "done" can carry a proof file
      const action = input?.action;
      const periods = ['last', 'week', 'month', 'lastMonth'];
      if (!['tasks', 'score', 'done', 'commits', 'commit'].includes(action) || (action === 'score' && !periods.includes(input.period))) {
        return send(res, 400, 'application/json', JSON.stringify({ error: 'Invalid workspace request.' }));
      }
      try {
        const ref = action === 'score' ? references[input.period] : /^commit/.test(action) ? { last: references.last } : null;
        const result = await run('employeeWorkspace_', [user.empId, action, input, ref]);
        return send(res, 200, 'application/json', JSON.stringify({ result }));
      } catch (error) {
        return send(res, 422, 'application/json', JSON.stringify({ error: error.message }));
      }
    }
    if (req.method === 'GET' && (p === '/' || p === '/exec')) {
      const u = url.searchParams.get('u'), k = url.searchParams.get('k');
      if (u && k) return send(res, 200, 'text/html; charset=utf-8', render('EmployeePage', { empId: u, key: k }, 'My Tasks · ZV Steels Pvt. Ltd.'));
      if (!authorized(req)) return askLogin(res);
      const me = auth.enabled() && auth.user(req);
      return send(res, 200, 'text/html; charset=utf-8', render('Index', {}, 'ZV Task Hub') + (me ? userChip(me) : ''));
    }
    if (req.method === 'POST' && p === '/rpc') {
      if (req.headers['x-requested-with'] !== 'ZVTaskHub') return send(res, 403, 'text/plain', 'Forbidden');
      const body = JSON.parse(await readBody(req, cfg.MAX_BODY));
      const fn = String(body.fn || ''), args = Array.isArray(body.args) ? body.args : [];
      if (Object.prototype.hasOwnProperty.call(SRV, fn)) {
        if (!authorized(req)) return send(res, 401, 'application/json', JSON.stringify({ error: 'Login required — reload the page.' }));
        try { const out = await SRV[fn](auth.user(req), ...args.slice(1)); return send(res, 200, 'application/json', JSON.stringify({ ok: true, result: out === undefined ? null : out })); }
        catch (e) { return send(res, 200, 'application/json', JSON.stringify({ ok: false, error: String((e && e.message) || e) })); }
      }
      if (!/^api_[A-Za-z0-9_]+$/.test(fn) || fn.endsWith('_') || !rt.has(fn)) return send(res, 404, 'application/json', JSON.stringify({ error: 'Unknown function ' + fn }));
      const user = auth.user(req);
      if (EMP_FNS.has(fn) && user?.role === 'employee' && String(args[0]) !== user.empId) {
        return send(res, 403, 'application/json', JSON.stringify({ error: 'This link belongs to another employee.' }));
      }
      if (!EMP_FNS.has(fn) && !authorized(req)) return send(res, 401, 'application/json', JSON.stringify({ error: 'Login required — reload the page.' }));
      try {
        if ((fn === 'api_fmsStatus' && args[1]) || fn === 'api_emWriteSheets') await fmsApps.refreshFeeds();   // "Read the FMS sheets now": the web apps too
        let out = await run(fn, args);
        if (fn === 'api_emScore') out = withReference(out, args[1]);
        return send(res, 200, 'application/json', JSON.stringify({ ok: true, result: out === undefined ? null : out }));
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (!/^(Planned date|Proof|This task|Please|Reason|Name|Email|Mobile|Task|The |A |No |Only|Completed date|Revised|Choose|Enter|Select|Pick|Date|Holiday|Live EM|That is)/.test(msg)) log('error', fn + ': ' + ((e && e.stack) || msg));
        return send(res, 200, 'application/json', JSON.stringify({ ok: false, error: msg }));
      }
    }
    const fm = /^\/files\/([A-Za-z0-9_-]{20,})(?:\/.*)?$/.exec(p);
    if (req.method === 'GET' && fm) {
      const f = store.getFile(fm[1]);
      const fp = path.join(cfg.FILES_DIR, fm[1]);
      if (!f || !fs.existsSync(fp)) return send(res, 404, 'text/plain', 'File not found');
      res.writeHead(200, Object.assign({ 'content-type': f.mime, 'content-length': f.size, 'content-disposition': 'inline; filename="' + f.name.replace(/"/g, '') + '"', 'cache-control': 'private, max-age=86400' }, SEC));
      return fs.createReadStream(fp).pipe(res);
    }
    if (req.method === 'GET' && p === '/admin/download-db') {
      if (!authorized(req)) return askLogin(res);
      const tmp = path.join(cfg.BACKUP_DIR, 'download-' + Date.now() + '.sqlite');
      store.backup(tmp);
      res.writeHead(200, Object.assign({ 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="zv-task-hub-' + new Date().toISOString().slice(0, 10) + '.sqlite"' }, SEC));
      const s = fs.createReadStream(tmp); s.pipe(res); s.on('close', () => fs.unlink(tmp, () => {}));
      return;
    }
    send(res, 404, 'text/plain', 'Not found');
  } catch (e) {
    log('error', req.method + ' ' + p + ': ' + ((e && e.stack) || e));
    if (!res.headersSent) send(res, e.code === 413 ? 413 : 500, 'application/json', JSON.stringify({ ok: false, error: e.code === 413 ? e.message : 'Server error — please try again.' }));
  }
});
server.requestTimeout = 180000;
server.headersTimeout = 30000;

/* ---------------- scheduled jobs (same times as the Apps Script triggers, IST) ---------------- */
const istNow = () => { const x = new Date(Date.now() + 330 * 60000); return { day: x.toISOString().slice(0, 10), hour: x.getUTCHours(), min: x.getUTCMinutes() }; };
const getP = k => props.getProperty(k) || '';
function setP(k, v) { props.setProperty(k, v); rt.commit(); }
async function job(name, fn) {
  try { const t0 = Date.now(); await run(fn, []); log('info', name + ' done in ' + (Date.now() - t0) + ' ms'); }
  catch (e) { log('error', name + ' failed: ' + ((e && e.stack) || e)); }
}
let lastQueue = 0, ticking = false, lastReads = null;
async function tick() {
  if (ticking) return; ticking = true;
  try {
    const n = istNow();
    // 1 AM nightly (checklist days ahead, queue tidy, EM tabs) — if the server was off at 1 AM, it runs as soon as it is back
    if (n.hour >= 1 && getP('SRV_NIGHTLY_DAY') !== n.day) { setP('SRV_NIGHTLY_DAY', n.day); await job('nightlyJob', 'nightlyJob'); }
    // backup every day after 2 AM
    if (n.hour >= 2 && getP('SRV_BACKUP_DAY') !== n.day) { setP('SRV_BACKUP_DAY', n.day); backup('daily'); }
    // morning reminders at REMINDER_HOUR (default 9) — idempotent, so a late start the same day still sends them once
    const hour = Number(getP('REMINDER_HOUR') || 9);
    if (n.hour >= hour && n.hour < 21 && getP('SRV_DAILY_DAY') !== n.day) { setP('SRV_DAILY_DAY', n.day); await job('dailyJob', 'dailyJob'); }
    // every 10 minutes: queued emails + EM Score refresh
    // The Google reads of the last run (FMS sheets) are fetched first, in the background, so the job itself is quick and
    // "mark done" and the other calls are not kept waiting behind it.
    if (Date.now() - lastQueue >= 10 * 60000) {
      lastQueue = Date.now();
      help.retry();
      try { await google.prefetch(lastReads); } catch (e) { log('warn', 'prefetch: ' + e.message); }
      try { await fmsApps.refreshFeeds(); } catch (e) { log('warn', 'FMS apps: ' + e.message); }
      google.record(true);
      try { await job('queueJob', 'queueJob'); } finally { const r = google.record(false); if (r && r.size) lastReads = r; }
    }
    else await run('mailBatchJob', []);   // waiting emails go out a few at a time, every 30 seconds
  } finally { ticking = false; }
}

function backup(kind) {
  try {
    const f = path.join(cfg.BACKUP_DIR, 'zv-task-hub-' + new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace(/[T:]/g, '-') + '-' + kind + '.sqlite');
    store.backup(f);
    const keep = Date.now() - cfg.BACKUP_KEEP_DAYS * 86400000;
    fs.readdirSync(cfg.BACKUP_DIR).filter(x => /^zv-task-hub-.*\.sqlite$/.test(x)).forEach(x => { const fp = path.join(cfg.BACKUP_DIR, x); if (fs.statSync(fp).mtimeMs < keep) fs.unlinkSync(fp); });
    log('info', 'backup written: ' + f);
  } catch (e) { log('error', 'backup failed: ' + e.message); }
}

server.listen(cfg.PORT, cfg.HOST, () => {
  log('info', 'ZV Task Hub running on http://' + cfg.HOST + ':' + cfg.PORT + '  (public link ' + cfg.BASE_URL + ')  db ' + cfg.DB_FILE);
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) log('warn', 'SMTP_USER / SMTP_PASS not set — emails will show as failed until they are set in .env');
  if (auth.enabled()) log('info', 'sign-in on: ' + auth.list().filter(u => u.active).length + ' active account(s)');
  else if (!cfg.APP_PASSWORD) log('warn', 'APP_PASSWORD not set — anyone with the link can open the app (same as the Google version).');
  if (!cfg.NO_JOBS) { setTimeout(tick, 5000); setInterval(tick, 30000); }
});

function shutdown(sig) {
  log('info', sig + ' → stopping after the current call…');
  server.close();
  const wait = setInterval(() => { if (!busy) { clearInterval(wait); try { rt.commit(); } catch (e) { log('error', e.message); } process.exit(0); } }, 100);
  setTimeout(() => process.exit(0), 60000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
