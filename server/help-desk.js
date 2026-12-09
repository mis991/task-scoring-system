'use strict';
const crypto = require('node:crypto');
const mail = require('./mail');

const DEFAULT_RECIPIENT = 'pc.zvsteels@gmail.com';
const categories = ['Problem', 'Query', 'Suggestion'];
const areas = ['Operations and production', 'Maintenance and breakdown', 'Quality and inspection', 'Safety and facilities', 'Materials and stock', 'Dispatch and logistics', 'Finance and billing', 'People and administration', 'Sales and customer service', 'IT and systems', 'Other'];
const workplaces = ['Factory or plant', 'Office', 'Warehouse or yard', 'Customer or field site', 'Other'];
const maxAttachmentBytes = 12 * 1024 * 1024;
const maxAttachmentEncoded = Math.ceil(maxAttachmentBytes / 3) * 4;
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);

function helpDesk(store, opts) {
  const db = store.db;
  const recipient = () => (opts && opts.recipient && opts.recipient()) || DEFAULT_RECIPIENT;
  db.exec(`CREATE TABLE IF NOT EXISTS help_tickets (
    id TEXT PRIMARY KEY, account TEXT NOT NULL, created TEXT NOT NULL, payload TEXT NOT NULL,
    image BLOB, image_type TEXT, sent TEXT, attempts INTEGER NOT NULL DEFAULT 0, last_attempt TEXT
  )`);
  const get = db.prepare('SELECT * FROM help_tickets WHERE id=?');
  const hasMail = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS);
  let lastError = '';
  function deliver(ticket, again) {
    if (!hasMail() || mail.remainingQuota(store) < 1 || (ticket.sent && !again)) return false;
    const p = JSON.parse(ticket.payload);
    const fields = [['Name',p.name],['Company',p.company || '—'],['Department',p.department],['Workplace',p.workplace || '—'],['Site or location',p.location || '—'],['Account',ticket.account],['Type',p.category],['Work area',p.area || '—'],['Reference',p.reference || '—'],['Submitted',ticket.created]];
    const accent = p.category === 'Problem' ? '#a42834' : '#1559a1';
    const rows = fields.map(([label,value]) => '<tr><th align="left" style="padding:7px 12px;background:#f3f5f8">' + escape(label) + '</th><td style="padding:7px 12px">' + escape(value) + '</td></tr>').join('');
    const attachmentTypes = { jpg:'image/jpeg', png:'image/png', webp:'image/webp', pdf:'application/pdf' };
    const attachment = ticket.image ? [{_name:'attachment.'+ticket.image_type, _mime:attachmentTypes[ticket.image_type], _bytes:Buffer.from(ticket.image)}] : [];
    db.prepare('UPDATE help_tickets SET attempts=attempts+1,last_attempt=? WHERE id=?').run(new Date().toISOString(),ticket.id);
    try {
      mail.send(store,{
        to:recipient(),subject:'['+p.category+'] '+p.subject+' · '+ticket.id,
        body:fields.map(([label,value])=>label+': '+value).join('\n')+'\n\n'+p.subject+'\n'+p.description,
        htmlBody:'<div style="max-width:640px;margin:auto;font:15px Arial,sans-serif;color:#182334"><div style="background:'+accent+';color:white;padding:18px"><strong>ZV Task Hub · Help Desk</strong><p style="margin:6px 0 0">'+escape(p.category)+' · '+escape(ticket.id)+'</p></div><div style="padding:18px"><h2 style="margin-top:0">'+escape(p.subject)+'</h2><table style="border-collapse:collapse;width:100%">'+rows+'</table><h3>Description</h3><p style="line-height:1.6">'+escape(p.description).replace(/\n/g,'<br>')+'</p>'+(attachment.length?'<p>Supporting file attached</p>':'')+'</div></div>',
        attachments:attachment,
      });
      db.prepare('UPDATE help_tickets SET sent=? WHERE id=?').run(new Date().toISOString(),ticket.id);
      return true;
    } catch (error) { lastError = String(error && error.message || error); return false; }
  }
  function submit(user, input) {
    const fields = {name:100,company:100,department:100,location:120,subject:120,description:3000,reference:160};
    const payload = {};
    for (const [key,max] of Object.entries(fields)) {
      const str=String(input[key] || '').trim();
      if (str.length>max || (!['reference','location'].includes(key) && !str) || (/\r|\n/.test(str) && key!=='description')) throw new Error('Please check the '+key+' field.');
      payload[key]=str;
    }
    if (!['ZV','ALCO'].includes(payload.company)) throw new Error('Select ZV or ALCO.');
    if (!categories.includes(input.category) || (input.area && !areas.includes(input.area)) || (input.workplace && !workplaces.includes(input.workplace))) throw new Error('Select a valid request type, work area and workplace.');
    payload.category=input.category;
    payload.area=input.area;
    payload.workplace=input.workplace;
    let image=null, type=null;
    if (input.image) {
      const badAttachment = 'Choose a PNG, JPEG, WebP or PDF file up to 12 MB.';
      if (typeof input.image!=='string' || input.image.length>maxAttachmentEncoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.image)) throw new Error(badAttachment);
      image=Buffer.from(input.image,'base64');
      if (image.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) type='png';
      else if (image.subarray(0,3).equals(Buffer.from('ffd8ff','hex'))) type='jpg';
      else if (image.toString('ascii',0,4)==='RIFF' && image.toString('ascii',8,12)==='WEBP') type='webp';
      else if (/^%PDF-[12]\.\d/.test(image.toString('ascii',0,8)) && image.subarray(Math.max(0,image.length-1024)).includes(Buffer.from('%%EOF'))) type='pdf';
      if (!type || image.length>maxAttachmentBytes) throw new Error(badAttachment);
    }
    const since=new Date(Date.now()-3600000).toISOString();
    const recent=db.prepare('SELECT count(*) n FROM help_tickets WHERE account=? AND created>?').get(user.email,since).n;
    if (recent>=5) throw new Error('Please wait before submitting another request.');
    const id='HD-'+crypto.randomBytes(6).toString('hex').toUpperCase();
    db.prepare('INSERT INTO help_tickets (id,account,created,payload,image,image_type) VALUES (?,?,?,?,?,?)').run(id,user.email,new Date().toISOString(),JSON.stringify(payload),image,type);
    return { id, sent:deliver(get.get(id)) };
  }
  function retry() {
    if (!hasMail()) return;
    const since=new Date(Date.now()-15*60000).toISOString();
    db.prepare('SELECT * FROM help_tickets WHERE sent IS NULL AND (last_attempt IS NULL OR last_attempt<?) ORDER BY created LIMIT 2').all(since).forEach(t => deliver(t));
  }
  /** admin list: newest first, without the files */
  function list(limit) {
    return db.prepare('SELECT id,account,created,payload,image_type,sent,attempts,last_attempt FROM help_tickets ORDER BY created DESC LIMIT ?').all(limit || 300)
      .map(t => Object.assign(JSON.parse(t.payload), { id:t.id, account:t.account, created:t.created, file:t.image_type || '', sent:t.sent, attempts:t.attempts, lastAttempt:t.last_attempt }));
  }
  function file(id) {
    const t = db.prepare('SELECT image,image_type FROM help_tickets WHERE id=?').get(String(id || ''));
    return t && t.image ? { bytes:Buffer.from(t.image), type:t.image_type, mime:{ jpg:'image/jpeg', png:'image/png', webp:'image/webp', pdf:'application/pdf' }[t.image_type] } : null;
  }
  /** admin: email one request now (again, if it was sent already) */
  function resend(id) {
    const t = get.get(String(id || ''));
    if (!t) throw new Error('No request ' + id + '.');
    if (!hasMail()) throw new Error('Email is not set up yet (Settings → Emails → Email account).');
    if (mail.remainingQuota(store) < 1) throw new Error('The daily email limit is reached. Try again tomorrow.');
    lastError = '';
    if (!deliver(t, true)) throw new Error(lastError || 'The email could not be sent.');
    return { id: t.id, to: recipient() };
  }
  return {submit,retry,list,file,resend,recipient};
}

module.exports = { helpDesk, escape, maxAttachmentEncoded };
