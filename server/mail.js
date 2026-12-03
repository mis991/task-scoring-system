'use strict';
/**
 * MailApp.sendEmail for the server: Gmail SMTP (pc.zvsteels@gmail.com + a Gmail App Password from the .env file).
 * Apps Script sends synchronously and reports an error right away, and the mailer code relies on that
 * (Sent / Held / Error per email) — so each email is sent by a short child process and we wait for its answer.
 */
const path = require('path');
const { spawnSync } = require('child_process');

const env = () => process.env;
function senderAddress() { return env().SMTP_USER || ''; }

/** Gmail allows ~500 recipients a day for a normal account; keep a safety margin (MAIL_DAILY_LIMIT). */
function remainingQuota(store) {
  const limit = Number(env().MAIL_DAILY_LIMIT || 400);
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  return Math.max(0, limit - store.mailsSentSince(since));
}

function send(store, o) {
  const to = String(o.to || '').trim();
  if (!to) throw new Error('Email has no recipient.');
  if (!env().SMTP_USER || !env().SMTP_PASS) {
    store.logMail(to, o.subject || '', false, 'SMTP not configured');
    throw new Error('Email is not set up on the server yet (SMTP_USER / SMTP_PASS in the .env file).');
  }
  if (remainingQuota(store) <= 0) {
    store.logMail(to, o.subject || '', false, 'daily limit reached');
    throw new Error('Service invoked too many times for one day: email (daily limit reached).');
  }
  const inline = Object.entries(o.inlineImages || {}).map(([cid, b]) => ({ cid, filename: b._name || cid, contentType: b._mime, content: b._bytes.toString('base64'), encoding: 'base64' }));
  const att = (o.attachments || []).map(b => ({ filename: b._name || 'file', contentType: b._mime, content: b._bytes.toString('base64'), encoding: 'base64' }));
  const msg = {
    from: { name: o.name || 'ZV Steels Pvt. Ltd.', address: env().SMTP_USER },
    to, cc: o.cc || undefined, bcc: o.bcc || undefined, replyTo: o.replyTo || undefined,
    subject: String(o.subject || ''), text: o.body || undefined, html: o.htmlBody || undefined,
    attachments: inline.concat(att),
  };
  const r = spawnSync(process.execPath, [path.join(__dirname, 'mail-worker.js')], {
    input: JSON.stringify(msg), encoding: 'utf8', timeout: 60000, env: process.env, maxBuffer: 10 * 1024 * 1024,
  });
  let res = null;
  try { res = JSON.parse(String(r.stdout || '').trim().split('\n').pop()); } catch (e) { res = null; }
  if (!res || !res.ok) {
    const err = (res && res.error) || (r.error && r.error.message) || String(r.stderr || '').slice(0, 300) || 'unknown error';
    store.logMail(to, msg.subject, false, err);
    throw new Error('Email could not be sent: ' + err);
  }
  store.logMail(to, msg.subject, true, null);
}

module.exports = { send, remainingQuota, senderAddress };
