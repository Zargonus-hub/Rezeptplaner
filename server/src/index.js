import { createApp } from './app.js';
import { startBackups } from './backup.js';

const e = process.env, publicUrl = (e.PUBLIC_URL || 'http://localhost:8090').replace(/\/+$/, '');
const log = s => console.log(new Date().toISOString(), s);
const app = createApp({
  dataDir: e.DATA_DIR || './data', webDir: e.WEB_DIR || undefined, publicUrl, log, trustProxy: e.TRUST_PROXY == '1',
  origins: [new URL(publicUrl).origin, ...(e.APP_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)],
});
app.server.listen(+(e.PORT || 8090), () => log(`Rezeptplaner-Server läuft auf Port ${e.PORT || 8090}, Adresse ${publicUrl}`));
const t = e.BACKUP_DIR ? startBackups(app.db, e.DATA_DIR || './data', e.BACKUP_DIR, log) : null;
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { clearInterval(t); await app.close(); process.exit(0); });
