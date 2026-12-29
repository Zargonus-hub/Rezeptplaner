// Tägliche Sicherung: Datenbank als vollständige Kopie, Fotos nur einmal (sie ändern sich nie).
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';

const stamp = d => d.toISOString().slice(0, 10);
export function backup(db, dir, out, keep = 14) {
  mkdirSync(path.join(out, 'blobs'), { recursive: true });
  const file = path.join(out, `rezeptplaner-${stamp(new Date())}.db`), tmp = file + '.tmp';
  rmSync(tmp, { force: true });
  db.raw.prepare('VACUUM INTO ?').run(tmp);
  for (const h of readdirSync(path.join(dir, 'blobs'))) {
    const src = path.join(dir, 'blobs', h), dst = path.join(out, 'blobs', h);
    mkdirSync(dst, { recursive: true });
    for (const f of readdirSync(src)) if (!f.endsWith('.tmp') && !existsSync(path.join(dst, f))) {
      copyFileSync(path.join(src, f), path.join(dst, f + '.tmp')); renameSync(path.join(dst, f + '.tmp'), path.join(dst, f));
    }
  }
  renameSync(tmp, file);
  const old = readdirSync(out).filter(f => /^rezeptplaner-[\d-]+\.db$/.test(f)).sort().slice(0, -keep);
  old.forEach(f => rmSync(path.join(out, f)));
  return file;
}
export function startBackups(db, dir, out, log) {
  const go = () => {
    try {
      const f = path.join(out, `rezeptplaner-${stamp(new Date())}.db`);
      if (!existsSync(f)) log(`Sicherung angelegt: ${backup(db, dir, out)} (${Math.round(statSync(f).size / 1024)} KB)`);
    } catch (e) { log('Sicherung fehlgeschlagen: ' + e.message); }
  };
  go(); return setInterval(go, 36e5);
}
