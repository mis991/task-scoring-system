/**
 * LOGIN LINK EMAIL — sent from Settings → Logins (server version). The link lets the employee choose a password
 * and sign in to their own workspace. Sent to the employee even while test mode is on (the Director decided this on
 * 8 Dec 2026, so logins can start before reminder emails go live); every other email still follows test mode.
 * Called by the server (server/logins.js), never from the browser (the name ends in _).
 */
function loginInviteMail_(empId, link, username, expires) {
  const emp = getEmployee_(String(empId));
  if (!emp) throw new Error('No employee ' + empId + '.');
  const inbox = String(emp.Email || '').trim();
  if (!isEmail_(inbox)) throw new Error(emp.Name + ' has no valid email.');
  const to = inbox;   // see above: login links ignore test mode
  const org = getSetting_('ORG_NAME', APP.ORG);
  const until = Utilities.formatDate(new Date(Number(expires)), APP.TZ, 'dd MMM yyyy, HH:mm');
  const F = 'font-family:Roboto,Segoe UI,Helvetica,Arial,sans-serif;';
  const brand = '#08604F';
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:#ECEFF1">' +
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#ECEFF1;padding:24px 10px"><tr><td align="center">' +
    '<table role="presentation" width="620" cellspacing="0" cellpadding="0" style="max-width:620px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12)">' +
    emailHeader_(brand, 'Task Hub · Your login') +
    '<tr><td style="padding:26px 28px 4px;' + F + 'font-size:16px;color:#212121">Dear <b>' + escHtml_(emp.Name) + '</b>,</td></tr>' +
    '<tr><td style="padding:6px 28px 10px;' + F + 'font-size:14px;line-height:1.7;color:#424242">You now have your own login for the ZV Task Hub. There you can see your pending tasks, mark them as done and check your EM Score. Click the button below and choose your password.</td></tr>' +
    '<tr><td style="padding:8px 28px"><table role="presentation" cellspacing="0" cellpadding="0" style="background:#F1F8F5;border:1px solid #CFE6DC;border-radius:6px;width:100%"><tr><td style="padding:14px 18px;' + F + 'font-size:14px;color:#212121">' +
    'Your username: <b style="font-size:16px">' + escHtml_(username) + '</b></td></tr></table></td></tr>' +
    '<tr><td style="padding:18px 28px 6px"><a href="' + escHtml_(link) + '" style="display:inline-block;background:' + brand + ';color:#ffffff;text-decoration:none;' + F + 'font-size:15px;font-weight:700;padding:12px 26px;border-radius:6px">Choose my password</a></td></tr>' +
    '<tr><td style="padding:8px 28px 4px;' + F + 'font-size:12.5px;line-height:1.6;color:#757575">This link works <b>once</b> and only until <b>' + escHtml_(until) + '</b>. After that, sign in at <a href="' + escHtml_(link.replace(/\/set-password.*$/, '/login')) + '" style="color:' + brand + '">' + escHtml_(link.replace(/\/set-password.*$/, '/login').replace(/^https?:\/\//, '')) + '</a> with your username and password.</td></tr>' +
    '<tr><td style="padding:22px 28px 4px;' + F + 'font-size:14px;line-height:1.6;color:#424242">Warm regards,<br><b>PC Team</b><br><span style="color:#757575">' + escHtml_(org) + '</span></td></tr>' +
    '<tr><td style="padding:16px 28px 22px;' + F + 'font-size:11.5px;line-height:1.6;color:#9E9E9E;border-top:1px solid #EEEEEE">This link is only for ' + escHtml_(emp.Name) + '. Do not forward it. If you did not expect this email, simply reply and let us know.</td></tr>' +
    '</table></td></tr></table></body></html>';
  const text = 'Dear ' + emp.Name + ',\n\n' +
    'You now have your own login for the ZV Task Hub. Open this link and choose your password:\n' + link + '\n\n' +
    'Your username: ' + username + '\n\nThe link works once and only until ' + until + '.\n\nWarm regards,\nPC Team\n' + org;
  const opt = { to: to, subject: 'Your ZV Task Hub login', htmlBody: html, body: text, name: APP.COMPANY + ' · PC Team', inlineImages: { zvlogo: logoBlob_() } };
  const admin = getSetting_('ADMIN_EMAIL', '');
  if (isEmail_(admin)) opt.replyTo = admin;
  MailApp.sendEmail(opt);
  return { to: to, test: false };
}
