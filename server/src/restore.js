// Sicherung einspielen. Server vorher anhalten. Aufruf: node src/restore.js <Datei im Backup-Ordner>
import { copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = process.env.DATA_DIR || './data', file = process.argv[2];
if (!file || !existsSync(file)) { console.error('Bitte die Sicherungsdatei angeben, z. B. /backups/rezeptplaner-2027-01-05.db'); process.exit(1); }
mkdirSync(dir, { recursive: true });
const db = path.join(dir, 'rezeptplaner.db');
if (existsSync(db)) {
  // Letzte Änderungen aus dem WAL in die Datei holen, dann den jetzigen Stand beiseitelegen.
  const d = new DatabaseSync(db); d.exec('PRAGMA wal_checkpoint(TRUNCATE)'); d.close();
  const aside = `${db}.vorher-${Date.now()}`; renameSync(db, aside); console.log('Bisheriger Stand liegt unter ' + aside);
}
for (const x of ['-wal', '-shm']) rmSync(db + x, { force: true });
copyFileSync(file, db);
const b = path.join(path.dirname(file), 'blobs');
if (existsSync(b)) cpSync(b, path.join(dir, 'blobs'), { recursive: true, force: false });
// Neue Kennung: Alle Geräte gleichen danach einmal vollständig ab.
const d = new DatabaseSync(db); d.prepare("UPDATE meta SET value=? WHERE key='epoch'").run(randomBytes(8).toString('hex')); d.close();
console.log('Sicherung eingespielt. Server jetzt wieder starten.');
