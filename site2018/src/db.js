import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const open = new Set();

export function numbered(db, sql) {
  const order = [];
  const statement = db.prepare(sql.replace(/\?(\d)/g, (_, n) => {
    order.push(n - 1);
    return '?';
  }));
  const run = (method) => (...values) => statement[method](...order.map((i) => values[i]));
  return { get: run('get'), all: run('all'), run: run('run') };
}

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  open.add(db);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY,
      username      TEXT    NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT    NOT NULL,
      birthday      TEXT    NOT NULL,
      gender        INTEGER NOT NULL,
      robux         INTEGER NOT NULL DEFAULT 0,
      status        TEXT    NOT NULL DEFAULT '',
      created_at    TEXT    NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT    PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
  `);
  return db;
}
