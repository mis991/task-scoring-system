'use strict';
/**
 * Sign-in for ZV Task Hub: one account per person, with a role.
 *
 *   director  — complete access: every task, every page, the whole dashboard, settings (admin)
 *   hr        — complete access, same as the director
 *   employee  — planned: sees only their own tasks and their own score (all its details), and can only mark
 *               their own tasks done. Not built yet: an employee account signs in and sees "coming soon";
 *               until then employees keep using their e-mailed link.
 *
 * The username is a short name (e.g. zam) or an email address; it is not case sensitive (stored lower case). Passwords are stored only as scrypt hashes.
 * Sessions are random tokens in an HttpOnly cookie; the database keeps only their SHA-256, so a copied
 * database cannot be used to sign in. Accounts are made on the server: node cli.js user-add (see cli.js).
 *
 * Until the first account exists the old behaviour stays (APP_PASSWORD, or open), so nothing locks anyone out.
 */
const crypto = require('crypto');

const ROLES = {
  director: { label: 'Director', app: true },
  hr: { label: 'HR', app: true },
  employee: { label: 'Employee', app: false },
};
const SESSION_DAYS = 30;
const COOKIE = 'zvsid';
const USER_RE = /^[a-z0-9][a-z0-9._@-]{1,59}$/;
const MIN_PASSWORD = 3;   // the director chose to allow short passwords (4 Dec 2026)

class Auth {
  constructor(db, opts) {
    this.db = db;
    this.secure = !!(opts && opts.secure);
    db.exec(`
      CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, emp_id TEXT NOT NULL DEFAULT '',
        pass TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created TEXT NOT NULL, last_login TEXT);
      CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, email TEXT NOT NULL REFERENCES users(email) ON DELETE CASCADE,
        created TEXT NOT NULL, expires INTEGER NOT NULL);
    `);
    this.fails = new Map();   // ip|email → {n, until}
  }

  /** true once any account exists: from then on the app needs a signed-in user */
  enabled() { return !!this.db.prepare('SELECT 1 FROM users LIMIT 1').get(); }

  static hash(password) {
    const salt = crypto.randomBytes(16);
    const h = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
    return 'scrypt$' + salt.toString('base64') + '$' + h.toString('base64');
  }
  static verify(password, stored) {
    const [kind, s, h] = String(stored || '').split('$');
    if (kind !== 'scrypt' || !s || !h) return false;
    const want = Buffer.from(h, 'base64');
    const got = crypto.scryptSync(String(password), Buffer.from(s, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(want, got);
  }

  addUser({ email, name, role, empId, password }) {
    email = String(email || '').trim().toLowerCase();
    if (!USER_RE.test(email)) throw new Error('Username must be 2–60 letters, digits or . _ @ - (e.g. zam or name@company.com).');
    if (!ROLES[role]) throw new Error('Role must be one of: ' + Object.keys(ROLES).join(', '));
    if (String(password || '').length < MIN_PASSWORD) throw new Error('Password must have at least ' + MIN_PASSWORD + ' characters.');
    if (this.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new Error('An account for ' + email + ' already exists (use user-password to change its password).');
    this.db.prepare('INSERT INTO users (email, name, role, emp_id, pass, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(email, String(name || email).trim(), role, String(empId || ''), Auth.hash(password), new Date().toISOString());
    return email;
  }
  setPassword(email, password) {
    if (String(password || '').length < MIN_PASSWORD) throw new Error('Password must have at least ' + MIN_PASSWORD + ' characters.');
    email = String(email || '').trim().toLowerCase();
    const r = this.db.prepare('UPDATE users SET pass = ? WHERE email = ?').run(Auth.hash(password), email);
    if (!r.changes) throw new Error('No account for ' + email);
    this.db.prepare('DELETE FROM sessions WHERE email = ?').run(email);   // signs that person out everywhere
  }
  setActive(email, on) {
    email = String(email || '').trim().toLowerCase();
    const r = this.db.prepare('UPDATE users SET active = ? WHERE email = ?').run(on ? 1 : 0, email);
    if (!r.changes) throw new Error('No account for ' + email);
    if (!on) this.db.prepare('DELETE FROM sessions WHERE email = ?').run(email);
  }
  list() { return this.db.prepare('SELECT email, name, role, emp_id AS empId, active, created, last_login AS lastLogin FROM users ORDER BY role, email').all(); }

  /** → {token, user} or throws a message fit for the login page */
  login(email, password, ip) {
    email = String(email || '').trim().toLowerCase();
    const key = ip + '|' + email, f = this.fails.get(key);
    if (f && f.n >= 8 && f.until > Date.now()) throw new Error('Too many wrong tries. Please wait 15 minutes.');
    const u = this.db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = u ? Auth.verify(password, u.pass) : (Auth.verify(password, Auth.DUMMY), false);   // same time with or without an account
    if (!ok || !u.active) {
      const n = (f && f.until > Date.now() ? f.n : 0) + 1;
      this.fails.set(key, { n, until: Date.now() + 15 * 60000 });
      throw new Error(ok ? 'This account is switched off.' : 'Wrong username or password.');
    }
    this.fails.delete(key);
    const token = crypto.randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    this.db.prepare('INSERT INTO sessions (token, email, created, expires) VALUES (?, ?, ?, ?)')
      .run(Auth.tokenHash(token), email, new Date().toISOString(), Date.now() + SESSION_DAYS * 86400000);
    this.db.prepare('UPDATE users SET last_login = ? WHERE email = ?').run(new Date().toISOString(), email);
    return { token, user: this.publicUser(u) };
  }
  logout(req) { const t = this.cookie(req); if (t) this.db.prepare('DELETE FROM sessions WHERE token = ?').run(Auth.tokenHash(t)); }

  /** the signed-in user of a request, or null */
  user(req) {
    const t = this.cookie(req);
    if (!t) return null;
    const u = this.db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.email = s.email WHERE s.token = ? AND s.expires > ? AND u.active = 1')
      .get(Auth.tokenHash(t), Date.now());
    return u ? this.publicUser(u) : null;
  }
  publicUser(u) { return { email: u.email, name: u.name, role: u.role, roleLabel: (ROLES[u.role] || {}).label || u.role, empId: u.emp_id, app: !!(ROLES[u.role] || {}).app }; }

  cookie(req) { const m = /(?:^|;\s*)zvsid=([A-Za-z0-9_-]{20,})/.exec(String(req.headers.cookie || '')); return m ? m[1] : ''; }
  setCookie(token) { return COOKIE + '=' + token + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + SESSION_DAYS * 86400 + (this.secure ? '; Secure' : ''); }
  clearCookie() { return COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (this.secure ? '; Secure' : ''); }
  static tokenHash(t) { return crypto.createHash('sha256').update(t).digest('base64url'); }
}
Auth.DUMMY = Auth.hash('not-a-real-password');
Auth.ROLES = ROLES;
Auth.MIN_PASSWORD = MIN_PASSWORD;

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** the sign-in page (plain HTML, no script needed) */
function loginPage({ error, email, next, notice }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Sign in · ZV Task Hub</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F1FA;font:15px/1.45 Roboto,system-ui,-apple-system,"Segoe UI",Arial,sans-serif;color:#1F1B2D}
.box{width:min(380px,92vw);background:#fff;border-radius:14px;box-shadow:0 8px 30px rgba(60,20,120,.12);overflow:hidden}
.top{background:#6A1B9A;color:#fff;padding:22px 26px}.top h1{margin:0;font-size:21px;font-weight:600}.top div{opacity:.85;font-size:13px;margin-top:2px}
form{padding:22px 26px 26px;display:grid;gap:14px}label{font-size:12.5px;font-weight:600;color:#5E5873;display:grid;gap:5px;text-transform:uppercase;letter-spacing:.03em}
input{font:inherit;padding:11px 12px;border:1px solid #D6D0E2;border-radius:8px;outline:none;text-transform:none;letter-spacing:0}input:focus{border-color:#6A1B9A;box-shadow:0 0 0 3px rgba(106,27,154,.15)}
button{font:inherit;font-weight:600;padding:12px;border:0;border-radius:8px;background:#6A1B9A;color:#fff;cursor:pointer;letter-spacing:.03em}button:hover{background:#581684}
.err{background:#FDECEA;color:#B71C1C;padding:10px 12px;border-radius:8px;font-size:13.5px}.ok{background:#EDE7F6;color:#4A148C;padding:10px 12px;border-radius:8px;font-size:13.5px}
.foot{font-size:12px;color:#8A849A;text-align:center;margin-top:-4px}
</style></head><body><div class="box"><div class="top"><h1>ZV Task Hub</h1><div>ZV Steels Pvt. Ltd.</div></div>
<form method="post" action="/login">${error ? `<div class="err">${esc(error)}</div>` : ''}${notice ? `<div class="ok">${esc(notice)}</div>` : ''}
<label>Username<input type="text" name="email" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus value="${esc(email)}"></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<input type="hidden" name="next" value="${esc(next || '/')}">
<button type="submit">SIGN IN</button><div class="foot">Forgot your password? Ask the director.</div></form></div></body></html>`;
}
/** one-time page to make the first (director) account; the server shows it only while no account exists, only on this computer */
function setupPage({ error, username, name }) {
  return loginPage({}).replace(/<form[\s\S]*<\/form>/, `<form method="post" action="/setup">
<div class="ok">First sign-in account: this makes the <b>Director</b> login. This page works only once, and only on this computer.</div>${error ? `<div class="err">${esc(error)}</div>` : ''}
<label>Username<input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus value="${esc(username)}"></label>
<label>Name<input type="text" name="name" required value="${esc(name)}"></label>
<label>Password<input type="password" name="password" autocomplete="new-password" required></label>
<label>Same password again<input type="password" name="password2" autocomplete="new-password" required></label>
<button type="submit">CREATE DIRECTOR LOGIN</button></form>`).replace('<title>Sign in', '<title>First account');
}
function notReadyPage(u) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>ZV Task Hub</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F1FA;font:15px/1.5 Roboto,system-ui,Arial,sans-serif;color:#1F1B2D}.box{width:min(420px,92vw);background:#fff;border-radius:14px;padding:26px;box-shadow:0 8px 30px rgba(60,20,120,.12)}a{color:#6A1B9A;font-weight:600}</style></head>
<body><div class="box"><h2 style="margin-top:0">Hello ${esc(u.name)}</h2><p>You are signed in as <b>${esc(u.roleLabel)}</b>. Your pages are not open yet — they are coming soon.</p><p><a href="/logout">Sign out</a></p></div></body></html>`;
}

module.exports = { Auth, loginPage, notReadyPage, setupPage, ROLES };
