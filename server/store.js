'use strict';
/**
 * SQLite storage for ZV Task Hub (built-in node:sqlite, no native add-ons).
 * Every "sheet" of the old Google-Sheet database is a set of rows here: one SQLite row per sheet row,
 * the cells stored as JSON (dates kept as real dates: {"$d": epochMs}). Script properties = table props.
 * All changes of one request / job are written in ONE transaction (all or nothing on disk).
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const enc = v => JSON.stringify(v, function (k, x) { const o = this[k]; return Object.prototype.toString.call(o) === '[object Date]' ? { $d: o.getTime() } : x; });
const dec = s => JSON.parse(s, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) && '$d' in v ? new Date(v.$d) : v));

class Store {
  constructor(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 10000;
      CREATE TABLE IF NOT EXISTS sheets (name TEXT PRIMARY KEY, pos INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cells (sheet TEXT NOT NULL, idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (sheet, idx));
      CREATE TABLE IF NOT EXISTS props (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created TEXT NOT NULL, trashed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS mail_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, rcpt TEXT NOT NULL, subject TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT);
    `);
  }

  loadSheets() {
    const out = [];
    const names = this.db.prepare('SELECT name FROM sheets ORDER BY pos').all();
    const q = this.db.prepare('SELECT idx, data FROM cells WHERE sheet = ? ORDER BY idx');
    for (const { name } of names) {
      const rows = [];
      for (const r of q.all(name)) rows[r.idx] = dec(r.data);
      for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
      out.push({ name, rows });
    }
    return out;
  }

  loadProps() {
    const o = {};
    for (const r of this.db.prepare('SELECT k, v FROM props').all()) o[r.k] = r.v;
    return o;
  }

  /**
   * Writes one batch atomically.
   * changes = { sheets: [{name, pos, full: bool, rows, dirty: Set<idx>}], dropped: [names], props: {k: v|null} }
   */
  commit(changes) {
    const db = this.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      const upSheet = db.prepare('INSERT INTO sheets (name, pos) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET pos = excluded.pos');
      const delAll = db.prepare('DELETE FROM cells WHERE sheet = ?');
      const delFrom = db.prepare('DELETE FROM cells WHERE sheet = ? AND idx >= ?');
      const put = db.prepare('INSERT INTO cells (sheet, idx, data) VALUES (?, ?, ?) ON CONFLICT(sheet, idx) DO UPDATE SET data = excluded.data');
      for (const n of changes.dropped || []) { delAll.run(n); db.prepare('DELETE FROM sheets WHERE name = ?').run(n); }
      for (const s of changes.sheets || []) {
        upSheet.run(s.name, s.pos);
        if (s.full) {
          delAll.run(s.name);
          s.rows.forEach((r, i) => { if (r && r.length) put.run(s.name, i, enc(r)); });
        } else {
          for (const i of s.dirty) {
            const r = s.rows[i];
            if (r && r.length) put.run(s.name, i, enc(r));
            else db.prepare('DELETE FROM cells WHERE sheet = ? AND idx = ?').run(s.name, i);
          }
          delFrom.run(s.name, s.rows.length);
        }
      }
      const setP = db.prepare('INSERT INTO props (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v');
      const delP = db.prepare('DELETE FROM props WHERE k = ?');
      for (const [k, v] of Object.entries(changes.props || {})) { if (v === null) delP.run(k); else setP.run(k, v); }
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch (x) { /* ignore */ }
      throw e;
    }
  }

  addFile(id, name, mime, size) {
    this.db.prepare('INSERT INTO files (id, name, mime, size, created) VALUES (?, ?, ?, ?, ?)').run(id, name, mime, size, new Date().toISOString());
  }
  getFile(id) { return this.db.prepare('SELECT * FROM files WHERE id = ? AND trashed = 0').get(id); }
  trashFile(id) { this.db.prepare('UPDATE files SET trashed = 1 WHERE id = ?').run(id); }

  logMail(rcpt, subject, ok, error) {
    this.db.prepare('INSERT INTO mail_log (at, rcpt, subject, ok, error) VALUES (?, ?, ?, ?, ?)').run(new Date().toISOString(), String(rcpt), String(subject).slice(0, 300), ok ? 1 : 0, error ? String(error).slice(0, 500) : null);
  }
  mailsSentSince(iso) { return this.db.prepare('SELECT COUNT(*) n FROM mail_log WHERE ok = 1 AND at >= ?').get(iso).n; }

  /** Consistent online copy of the whole database (safe while the app runs). */
  backup(toFile) {
    fs.mkdirSync(path.dirname(toFile), { recursive: true });
    if (fs.existsSync(toFile)) fs.unlinkSync(toFile);
    this.db.prepare('VACUUM INTO ?').run(toFile);
  }

  close() { try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch (e) { /* ignore */ } this.db.close(); }

  integrity() { return this.db.prepare('PRAGMA integrity_check').get().integrity_check; }
}

module.exports = { Store, enc, dec };
