'use strict';
// Sends ONE email given as JSON on stdin; prints {"ok":true} or {"ok":false,"error":"..."}.
const nodemailer = require('nodemailer');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', async () => {
  try {
    const msg = JSON.parse(input);
    const t = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_PORT || 465) === '465',
      auth: { user: process.env.SMTP_USER, pass: String(process.env.SMTP_PASS || '').replace(/\s+/g, '') },
      connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 40000,
    });
    await t.sendMail(msg);
    process.stdout.write(JSON.stringify({ ok: true }) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: String((e && e.message) || e).slice(0, 400) }) + '\n');
  }
});
