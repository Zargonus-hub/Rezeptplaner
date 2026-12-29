// Datenbank: eine SQLite-Datei. Schema-Änderungen kommen als neuer Eintrag ans Ende von MIGRATIONS.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  -- Konten. admin darf neue Personen einladen und Passwort-Codes ausstellen.
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    pass TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL
  );

  -- Anmeldungen, eine je Gerät. Gespeichert wird nur der Hash des Schlüssels.
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seen INTEGER NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- seq zählt jede Änderung im Haushalt hoch. Geräte fragen: „Was ist neu seit seq X?“
  CREATE TABLE households (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    seq INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL
  );

  -- Vorerst ein Haushalt je Konto (PRIMARY KEY auf user_id).
  CREATE TABLE members (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','member')),
    joined INTEGER NOT NULL
  );
  CREATE INDEX members_household ON members(household_id);

  -- Einmal-Codes: account = Konto anlegen, household = Konto anlegen und/oder beitreten, reset = neues Passwort.
  CREATE TABLE codes (
    hash TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('account','household','reset')),
    household_id TEXT REFERENCES households(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );

  -- Alle Haushaltsdaten als einzelne Datensätze (Rezept, Plantag, Listeneintrag, ...).
  -- data = NULL heißt gelöscht. Der Eintrag bleibt, damit andere Geräte davon erfahren.
  CREATE TABLE records (
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    data TEXT,
    user_id TEXT,
    changed INTEGER NOT NULL,
    PRIMARY KEY (household_id, id)
  );
  CREATE INDEX records_rev ON records(household_id, rev);

  -- Fotos liegen als Dateien im Ordner blobs, hier nur Art und Größe.
  CREATE TABLE blobs (
    household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    PRIMARY KEY (household_id, hash)
  );
  `,
];

export function openDb(dir) {
  mkdirSync(path.join(dir, 'blobs'), { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'rezeptplaner.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA synchronous=NORMAL;');
  const cache = new Map();
  const q = sql => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
  const api = {
    raw: db,
    get: (sql, ...a) => q(sql).get(...a),
    all: (sql, ...a) => q(sql).all(...a),
    run: (sql, ...a) => q(sql).run(...a),
    // node:sqlite arbeitet synchron: In fn darf kein await stehen, dann ist jede Transaktion unteilbar.
    tx(fn) {
      db.exec('BEGIN IMMEDIATE');
      try { const r = fn(); db.exec('COMMIT'); return r; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    close: () => db.close(),
  };
  const v = db.prepare('PRAGMA user_version').get().user_version;
  for (let i = v; i < MIGRATIONS.length; i++) api.tx(() => { db.exec(MIGRATIONS[i]); db.exec(`PRAGMA user_version=${i + 1}`); });
  // Kennung dieses Datenstands. Nach dem Einspielen eines Backups wechselt sie, dann gleichen Geräte alles neu ab.
  api.run("INSERT OR IGNORE INTO meta VALUES('epoch',?)", randomBytes(8).toString('hex'));
  api.epoch = api.get("SELECT value FROM meta WHERE key='epoch'").value;
  return api;
}
