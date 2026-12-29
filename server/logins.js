'use strict';
/**
 * Login links for employees. An admin clicks once (or per person); each employee gets an email with a personal link,
 * opens it, chooses a password and is signed in to their workspace.
 *
 * A link works once, for LINK_DAYS days; a new link for the same person replaces the older unused one.
 * The database keeps only the SHA-256 of a link's token, so a copied database cannot be used to set a password.
 * Username: the employee's own email (when it is valid and not shared with another active person), else their
 * employee ID in lower case (e.g. id-4). Someone who already has an account keeps their username.
 */
const crypto = require('crypto');
const { Auth } = require('./auth');

const LINK_DAYS = 7;
const GAP_MS = 1500;   // between emails of a "send to everyone" run, so other users are not kept waiting

function logins({ db, auth, rt, run, baseUrl, log }) {
  db.exec(`CREATE TABLE IF NOT EXISTS login_invites (token TEXT PRIMARY KEY, emp_id TEXT NOT NULL, username TEXT NOT NULL,
    created TEXT NOT NULL, expires INTEGER NOT NULL, used TEXT, sent TEXT, error TEXT, by TEXT);
    CREATE INDEX IF NOT EXISTS login_invites_emp ON login_invites (emp_id);`);
  const hash = t => crypto.createHash('sha256').update(String(t)).digest('base64url');
  const ctx = rt.ctx;
  const id = e => String(e.EmpID);
  const mailOf = e => String(e.Email || '').trim().toLowerCase();
  const empUser = (users, e) => users.find(u => u.role === 'employee' && u.empId === id(e));
  // a person listed twice (ZV + ALCO, EM_SAME_PERSON) has ONE login, on the main ID — unless the main ID has no active Employees
  // record (Veena ID-66 → ID-25, Tabassum ID-67 → ID-26: old FMS IDs only), then the record itself has the login (12 Dec 2026)
  const mainId = e => {
    const m = String(ctx.emPersonId_(id(e)));
    if (m === id(e)) return m;
    return ctx.getEmployees_().some(x => id(x) === m && ctx.isActive_(x)) ? m : id(e);
  };

  function usernameFor(e, emps, users) {
    const u = empUser(users, e);
    if (u) return u.email;
    const taken = n => users.some(x => x.email === n);
    const mail = mailOf(e);
    const shared = emps.some(x => ctx.isActive_(x) && mailOf(x) === mail && mainId(x) !== mainId(e));
    if (ctx.isEmail_(mail) && Auth.USER_RE.test(mail) && !shared && !taken(mail)) return mail;
    let n = id(e).toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!Auth.USER_RE.test(n) || taken(n)) n = 'emp-' + n;
    return n;
  }

  function latestInvites() {
    const m = new Map();
    db.prepare('SELECT * FROM login_invites ORDER BY created DESC').all().forEach(r => { if (!m.has(r.emp_id)) m.set(r.emp_id, r); });
    return m;
  }

  /** every employee with their login state, for the admin page */
  function list() {
    const emps = ctx.getEmployees_(), users = auth.list(), inv = latestInvites(), now = Date.now();
    return emps.map(e => {
      const u = empUser(users, e), i = inv.get(id(e));
      if (mainId(e) !== id(e)) {
        const m = emps.find(x => id(x) === mainId(e));
        return { empId: id(e), name: e.Name, dept: e.Department || '', location: e.Location || '', email: e.Email || '', emailOk: ctx.isEmail_(e.Email),
          active: ctx.isActive_(e), sameAs: mainId(e), sameAsName: m ? m.Name : mainId(e), username: '', account: 'same', lastLogin: null, invite: null };
      }
      return {
        empId: id(e), name: e.Name, dept: e.Department || '', location: e.Location || '', email: e.Email || '',
        emailOk: ctx.isEmail_(e.Email), active: ctx.isActive_(e),
        username: usernameFor(e, emps, users), account: u ? (u.active ? 'on' : 'off') : 'none', lastLogin: u ? u.lastLogin : null,
        invite: i ? { created: i.created, expires: i.expires, used: i.used, sent: i.sent, error: i.error, valid: !i.used && i.expires > now } : null,
      };
    });
  }

  /** a fresh link for one employee (replaces their older unused link) */
  function create(empId, by) {
    const emps = ctx.getEmployees_(), e = emps.find(x => id(x) === String(empId));
    if (!e) throw new Error('No employee ' + empId + '.');
    if (!ctx.isActive_(e)) throw new Error(e.Name + ' is inactive.');
    if (mainId(e) !== id(e)) throw new Error(e.Name + ' (' + id(e) + ') is the same person as ' + mainId(e) + ' and uses that login — send the link from ' + mainId(e) + '.');
    const users = auth.list(), u = empUser(users, e);
    if (u && !u.active) throw new Error(e.Name + "'s login is switched off. Switch it on first.");
    const username = usernameFor(e, emps, users);
    const token = crypto.randomBytes(24).toString('base64url');
    const expires = Date.now() + LINK_DAYS * 86400000;
    db.prepare('DELETE FROM login_invites WHERE emp_id = ? AND used IS NULL').run(id(e));
    db.prepare('INSERT INTO login_invites (token, emp_id, username, created, expires, by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hash(token), id(e), username, new Date().toISOString(), expires, String(by || ''));
    return { emp: e, username, expires, hash: hash(token), link: baseUrl + '/set-password?t=' + token };
  }

  /** makes a link and emails it (test mode: to the test inbox) → {to, test} */
  async function send(empId, by) {
    const e = ctx.getEmployee_(String(empId));
    if (e && !ctx.isEmail_(e.Email)) throw new Error(e.Name + ' has no valid email. Use Copy link and send it another way.');
    const inv = create(empId, by);
    try {
      const r = await run('loginInviteMail_', [inv.emp.EmpID, inv.link, inv.username, inv.expires]);
      // test mode: only the test inbox got it, so the person still counts as "not emailed" (Email everyone includes them later)
      if (!(r && r.test)) db.prepare('UPDATE login_invites SET sent = ?, error = NULL WHERE token = ?').run(new Date().toISOString(), inv.hash);
      return Object.assign({ name: inv.emp.Name, username: inv.username }, r);
    } catch (err) {
      const msg = String((err && err.message) || err).replace(/^Error:\s*/, '');
      db.prepare('UPDATE login_invites SET error = ? WHERE token = ?').run(msg.slice(0, 300), inv.hash);
      throw new Error(msg);
    }
  }

  /* ---- one click: email everyone who has no login yet (in the background, one email at a time) ---- */
  let job = null;
  function sendAllTargets() {
    return list().filter(r => r.active && r.account === 'none' && r.emailOk && !(r.invite && r.invite.valid && r.invite.sent));
  }
  function sendAll(by) {
    if (job && job.running) throw new Error('Login links are already being sent (' + job.done + ' of ' + job.total + ').');
    if (!(process.env.SMTP_USER && process.env.SMTP_PASS)) throw new Error('Email is not set up yet (Settings → Emails → Email account).');
    const targets = sendAllTargets();
    if (!targets.length) throw new Error('Everyone with a valid email already has a login or an unused link.');
    job = { running: true, total: targets.length, done: 0, sent: 0, failed: [], started: new Date().toISOString(), by };
    log('info', 'login links: sending ' + targets.length + ' (by ' + by + ')');
    (async () => {
      for (const t of targets) {
        try { await send(t.empId, by); job.sent++; }
        catch (err) {
          job.failed.push({ name: t.name, error: err.message });
          if (/daily limit|not set up/i.test(err.message)) { job.stopped = err.message; break; }
        }
        job.done++;
        await new Promise(r => setTimeout(r, GAP_MS));
      }
      job.running = false; job.finished = new Date().toISOString();
      log('info', 'login links: ' + job.sent + ' sent, ' + job.failed.length + ' failed');
    })();
    return status();
  }
  function status() { return job ? Object.assign({}, job, { failed: job.failed.slice() }) : null; }

  /* ---- the link itself ---- */
  function check(token) {
    const r = token ? db.prepare('SELECT * FROM login_invites WHERE token = ?').get(hash(token)) : null;
    if (!r) throw new Error('This link is not valid. Please ask your manager for a new login link.');
    if (r.used) throw new Error('This link has already been used. Sign in with your username and password, or ask your manager for a new link.');
    if (r.expires < Date.now()) throw new Error('This link has expired. Please ask your manager for a new login link.');
    const e = ctx.getEmployee_(r.emp_id);
    if (!e || !ctx.isActive_(e)) throw new Error('Your profile is not active. Please contact your manager.');
    return { r, e };
  }
  /** for the page: who the link is for */
  function peek(token) { const { r, e } = check(token); return { name: e.Name, username: r.username }; }
  /** sets the password, uses up the link, signs in → {token, user} */
  function use(token, password, password2) {
    const { r, e } = check(token);
    if (String(password || '').length < Auth.MIN_PASSWORD) throw new Error('Password must have at least ' + Auth.MIN_PASSWORD + ' characters.');
    if (password !== password2) throw new Error('The two passwords are not the same.');
    const u = auth.list().find(x => x.email === r.username);
    if (u && (u.role !== 'employee' || u.empId !== r.emp_id)) throw new Error('This username belongs to another account. Please ask your manager for a new link.');
    if (u && !u.active) throw new Error('Your login is switched off. Please contact your manager.');
    if (u) auth.setPassword(r.username, password);
    else auth.addUser({ email: r.username, name: e.Name, role: 'employee', empId: r.emp_id, password });
    db.prepare('UPDATE login_invites SET used = ? WHERE token = ?').run(new Date().toISOString(), r.token);
    log('info', 'login link used: ' + r.username + ' (' + r.emp_id + ')');
    return auth.startSession(r.username);
  }

  /** switch an employee's login off / on */
  function setActive(empId, on) {
    const u = auth.list().find(x => x.role === 'employee' && x.empId === String(empId));
    if (!u) throw new Error('This person has no login yet.');
    auth.setActive(u.email, !!on);
    if (!on) db.prepare('DELETE FROM login_invites WHERE emp_id = ? AND used IS NULL').run(String(empId));
  }

  return { list, create, send, sendAll, sendAllTargets, status, peek, use, setActive, LINK_DAYS };
}

module.exports = { logins };
