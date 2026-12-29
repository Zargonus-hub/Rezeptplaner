import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { openDb } from './db.js';
import { DAY, checkPassword, codeHash, hashPassword, limiter, newCode, newId, newToken, sha } from './auth.js';

const SESSION = 180 * DAY, QUOTA = 500 * 1024 * 1024, PAGE = 500;
class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const need = (ok, status, msg) => { if (!ok) throw new Fail(status, msg); };
const str = (v, max, msg) => { need(typeof v == 'string' && v.trim() && v.trim().length <= max, 400, msg); return v.trim(); };
const mail = v => { const m = str(v, 200, 'Bitte gib deine E-Mail-Adresse ein.').toLowerCase(); need(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m), 400, 'Diese E-Mail-Adresse sieht nicht richtig aus.'); return m; };
const pass = v => { need(typeof v == 'string' && v.length >= 10 && v.length <= 200, 400, 'Das Passwort braucht mindestens 10 Zeichen.'); return v; };
// Bildart am Inhalt erkennen, nicht an der Angabe des Browsers. SVG ist absichtlich nicht dabei.
const imgType = b => b[0] == 0xff && b[1] == 0xd8 ? 'image/jpeg' : b.subarray(0, 4).toString('hex') == '89504e47' ? 'image/png' : b.subarray(0, 4).toString() == 'RIFF' && b.subarray(8, 12).toString() == 'WEBP' ? 'image/webp' : null;
const KEY = /^[a-z]\/[^\u0000-\u001f]{1,300}$/, HASH = /^[0-9a-f]{64}$/;

async function body(req, max) {
  need(+(req.headers['content-length'] || 0) <= max, 413, 'Das ist zu groß.');
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; need(n <= max, 413, 'Das ist zu groß.'); parts.push(c); }
  return Buffer.concat(parts);
}

export function createApp({ dataDir, webDir, origins = [], publicUrl = '', trustProxy = false, log = console.log, limits = true }) {
  const db = openDb(dataDir), hit = limiter(), allowed = new Set(origins);
  let setupToken = null;
  if (!db.get('SELECT 1 FROM users')) { setupToken = newToken(); log(`Noch kein Konto. Admin-Konto anlegen: ${publicUrl}/#setup=${setupToken}`); }

  const ip = req => trustProxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',').pop().trim() : req.socket.remoteAddress;
  const slow = (key, max, ms) => need(!limits || hit(key, max, ms), 429, 'Zu viele Versuche. Bitte warte kurz und versuche es dann noch einmal.');

  // ---------- Konten ----------
  const login = userId => { const t = newToken(); db.run('INSERT INTO sessions VALUES(?,?,?,?)', sha(t), userId, Date.now(), Date.now() + SESSION); return t; };
  function userByToken(t) {
    if (!t) return null;
    const h = sha(t), s = db.get('SELECT u.id,u.email,u.name,u.admin,s.seen,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=?', h);
    if (!s || s.expires < Date.now()) return null;
    if (Date.now() - s.seen > DAY / 4) db.run('UPDATE sessions SET seen=?,expires=? WHERE hash=?', Date.now(), Date.now() + SESSION, h);
    return { ...s, hash: h };
  }
  const membership = uid => db.get('SELECT h.id,h.name,h.seq,m.role FROM members m JOIN households h ON h.id=m.household_id WHERE m.user_id=?', uid);
  function me(u) {
    const h = membership(u.id);
    return {
      user: { id: u.id, name: u.name, email: u.email, admin: !!u.admin },
      household: h ? { id: h.id, name: h.name, role: h.role, members: db.all('SELECT u.id,u.name,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.household_id=? ORDER BY m.joined,u.id', h.id) } : null,
    };
  }
  const openCode = (code, types) => {
    const c = db.get('SELECT * FROM codes WHERE hash=?', codeHash(code || ''));
    need(c && c.expires > Date.now() && types.includes(c.type), 404, 'Dieser Code ist abgelaufen, schon benutzt oder falsch geschrieben.');
    return c;
  };
  const useCode = c => need(db.run('DELETE FROM codes WHERE hash=?', c.hash).changes == 1, 404, 'Dieser Code wurde gerade schon benutzt.');
  const makeCode = (type, by, o = {}) => { const c = newCode(); db.run('INSERT INTO codes VALUES(?,?,?,?,?,?)', codeHash(c), type, o.household || null, o.user || null, by, Date.now() + (o.ttl || 7 * DAY)); return c; };
  const addMember = (uid, hid, role) => {
    need(!membership(uid), 409, 'Du bist schon in einem Haushalt. Verlasse ihn zuerst.');
    db.run('INSERT INTO members VALUES(?,?,?,?)', uid, hid, role, Date.now());
  };
  const myHome = u => { const h = membership(u.id); need(h, 409, 'Du bist gerade in keinem Haushalt.'); return h; };
  const blobPath = (hid, hash) => path.join(dataDir, 'blobs', hid, hash);

  // ---------- Live-Kanal ----------
  const rooms = new Map(); // Haushalt -> Menge offener Verbindungen
  const send = (ws, m) => { if (ws.readyState == 1) ws.send(JSON.stringify(m)); };
  const cast = (hid, m) => (rooms.get(hid) || []).forEach(ws => send(ws, m));
  const presence = hid => cast(hid, { t: 'online', ids: [...new Set([...(rooms.get(hid) || [])].map(w => w.uid))] });
  const drop = test => rooms.forEach(s => s.forEach(ws => { if (test(ws)) { send(ws, { t: 'bye' }); ws.close(4001); } }));

  // ---------- Routen ----------
  const J = req => body(req, 2 * 1024 * 1024).then(b => { try { const o = JSON.parse(b.toString() || '{}'); need(o && typeof o == 'object' && !Array.isArray(o), 400, 'Ungültige Anfrage.'); return o; } catch (e) { throw e instanceof Fail ? e : new Fail(400, 'Ungültige Anfrage.'); } });
  const open = { // ohne Anmeldung
    'GET /api/health': () => { db.get('SELECT 1'); return { status: 'ok' }; },
    'POST /api/setup': async req => {
      const b = await J(req); need(setupToken && sha(String(b.code)) == sha(setupToken), 403, 'Dieser Einrichtungslink gilt nicht mehr.');
      const name = str(b.name, 40, 'Bitte gib deinen Namen ein.'), email = mail(b.email), h = await hashPassword(pass(b.password)), id = newId();
      need(setupToken, 403, 'Dieser Einrichtungslink gilt nicht mehr.'); setupToken = null;
      db.run('INSERT INTO users VALUES(?,?,?,?,1,?)', id, email, name, h, Date.now());
      return { token: login(id), ...me(db.get('SELECT * FROM users WHERE id=?', id)) };
    },
    'POST /api/register': async req => {
      const b = await J(req), c = openCode(b.code, ['account', 'household']);
      const name = str(b.name, 40, 'Bitte gib deinen Namen ein.'), email = mail(b.email), h = await hashPassword(pass(b.password)), id = newId();
      db.tx(() => {
        need(!db.get('SELECT 1 FROM users WHERE email=?', email), 409, 'Mit dieser E-Mail gibt es schon ein Konto. Melde dich an und gib den Code dann ein.');
        useCode(c);
        db.run('INSERT INTO users VALUES(?,?,?,?,0,?)', id, email, name, h, Date.now());
        if (c.type == 'household') addMember(id, c.household_id, 'member');
      });
      if (c.household_id) cast(c.household_id, { t: 'members' });
      return { token: login(id), ...me(db.get('SELECT * FROM users WHERE id=?', id)) };
    },
    'POST /api/login': async req => {
      const b = await J(req), email = mail(b.email); slow('m:' + email, 20, 9e5);
      const u = db.get('SELECT * FROM users WHERE email=?', email);
      need(await checkPassword(u && u.pass, String(b.password || '').slice(0, 200)), 401, 'E-Mail oder Passwort stimmt nicht.');
      return { token: login(u.id), ...me(u) };
    },
    'POST /api/reset': async req => {
      const b = await J(req), c = openCode(b.code, ['reset']), h = await hashPassword(pass(b.password));
      db.tx(() => { useCode(c); db.run('UPDATE users SET pass=? WHERE id=?', h, c.user_id); db.run('DELETE FROM sessions WHERE user_id=?', c.user_id); });
      drop(ws => ws.uid == c.user_id);
      return { token: login(c.user_id), ...me(db.get('SELECT * FROM users WHERE id=?', c.user_id)) };
    },
  };
  const authed = { // mit Anmeldung
    'GET /api/me': (req, u) => me(u),
    'POST /api/logout': (req, u) => { db.run('DELETE FROM sessions WHERE hash=?', u.hash); drop(ws => ws.sess == u.hash); return {}; },
    'POST /api/password': async (req, u) => {
      const b = await J(req); slow('p:' + u.id, 10, 9e5);
      need(await checkPassword(db.get('SELECT pass FROM users WHERE id=?', u.id).pass, String(b.old || '').slice(0, 200)), 400, 'Das bisherige Passwort stimmt nicht.');
      const h = await hashPassword(pass(b.password));
      db.tx(() => { db.run('UPDATE users SET pass=? WHERE id=?', h, u.id); db.run('DELETE FROM sessions WHERE user_id=? AND hash<>?', u.id, u.hash); });
      drop(ws => ws.uid == u.id && ws.sess != u.hash); return {};
    },
    'POST /api/invite': (req, u) => { need(u.admin, 403, 'Das darf nur der Admin.'); return { code: makeCode('account', u.id) }; },
    'POST /api/reset-code': async (req, u) => {
      need(u.admin, 403, 'Das darf nur der Admin.'); const x = db.get('SELECT id FROM users WHERE email=?', mail((await J(req)).email));
      need(x, 404, 'Mit dieser E-Mail gibt es kein Konto.'); return { code: makeCode('reset', u.id, { user: x.id, ttl: DAY }) };
    },
    'POST /api/household': async (req, u) => {
      const name = str((await J(req)).name, 40, 'Bitte gib dem Haushalt einen Namen.'), id = newId();
      db.tx(() => { db.run('INSERT INTO households VALUES(?,?,0,?)', id, name, Date.now()); addMember(u.id, id, 'owner'); });
      return me(u);
    },
    'POST /api/household/join': async (req, u) => {
      const c = openCode((await J(req)).code, ['household']);
      db.tx(() => { addMember(u.id, c.household_id, 'member'); useCode(c); });
      cast(c.household_id, { t: 'members' }); return me(u);
    },
    'POST /api/household/invite': (req, u) => ({ code: makeCode('household', u.id, { household: myHome(u).id }) }),
    'POST /api/household/rename': async (req, u) => {
      const h = myHome(u), name = str((await J(req)).name, 40, 'Bitte gib dem Haushalt einen Namen.'); need(h.role == 'owner', 403, 'Das darf nur, wer den Haushalt verwaltet.');
      db.run('UPDATE households SET name=? WHERE id=?', name, h.id); cast(h.id, { t: 'members' }); return me(u);
    },
    // Ohne user oder mit der eigenen Kennung: Haushalt verlassen. Sonst: jemanden entfernen (nur Verwaltung).
    'POST /api/household/remove': async (req, u) => {
      const h = myHome(u), id = (await J(req)).user || u.id;
      need(id == u.id || h.role == 'owner', 403, 'Das darf nur, wer den Haushalt verwaltet.');
      need((membership(id) || {}).id == h.id, 404, 'Diese Person ist nicht in deinem Haushalt.');
      const gone = db.tx(() => {
        db.run('DELETE FROM members WHERE user_id=?', id);
        db.run("DELETE FROM codes WHERE type='household' AND household_id=? AND created_by=?", h.id, id);
        const rest = db.all('SELECT user_id,role FROM members WHERE household_id=? ORDER BY joined,user_id', h.id);
        if (!rest.length) { db.run('DELETE FROM households WHERE id=?', h.id); return true; }
        if (!rest.some(m => m.role == 'owner')) db.run("UPDATE members SET role='owner' WHERE user_id=?", rest[0].user_id);
      });
      drop(ws => ws.uid == id && ws.hid == h.id);
      if (gone) await rm(path.join(dataDir, 'blobs', h.id), { recursive: true, force: true }); else cast(h.id, { t: 'members' });
      return me(u);
    },

    // ---------- Synchronisieren ----------
    'GET /api/sync': (req, u, url) => {
      const h = myHome(u), since = Math.max(0, Math.trunc(+url.searchParams.get('since')) || 0);
      const l = db.all('SELECT id,rev,data FROM records WHERE household_id=? AND rev>? ORDER BY rev LIMIT ?', h.id, since, PAGE + 1), more = l.length > PAGE;
      if (more) l.pop();
      return { household: h.id, epoch: db.epoch, seq: more ? l[l.length - 1].rev : h.seq, more, records: l.map(r => ({ id: r.id, rev: r.rev, data: r.data && JSON.parse(r.data) })) };
    },
    // Jede Änderung nennt die Fassung (base), auf der sie beruht. Hat inzwischen jemand anders
    // gespeichert, wird sie nicht übernommen: Das Gerät holt den neuen Stand, führt zusammen und schickt erneut.
    'POST /api/sync': async (req, u) => {
      const b = await J(req), list = b.changes;
      need(Array.isArray(list) && list.length <= PAGE, 400, 'Ungültige Anfrage.');
      for (const c of list) need(c && KEY.test(c.id) && Number.isInteger(c.base) && (c.data === null || (typeof c.data == 'object' && !Array.isArray(c.data))), 400, 'Ungültiger Datensatz.');
      const h = myHome(u);
      need(b.household == h.id && b.epoch == db.epoch, 409, 'Bitte neu abgleichen.');
      const r = db.tx(() => {
        let seq = db.get('SELECT seq FROM households WHERE id=?', h.id).seq; const s0 = seq;
        const results = list.map(c => {
          const cur = db.get('SELECT rev FROM records WHERE household_id=? AND id=?', h.id, c.id);
          if ((cur ? cur.rev : 0) != c.base) return { id: c.id, conflict: true };
          db.run('INSERT INTO records VALUES(?,?,?,?,?,?) ON CONFLICT(household_id,id) DO UPDATE SET rev=excluded.rev,data=excluded.data,user_id=excluded.user_id,changed=excluded.changed',
            h.id, c.id, ++seq, c.data && JSON.stringify(c.data), u.id, Date.now());
          return { id: c.id, rev: seq };
        });
        if (seq != s0) db.run('UPDATE households SET seq=? WHERE id=?', seq, h.id);
        return { results, seq, changed: seq != s0 };
      });
      if (r.changed) cast(h.id, { t: 'change', seq: r.seq, from: String(b.device || '') });
      return { results: r.results };
    },
    'POST /api/blobs/missing': async (req, u) => {
      const h = myHome(u), l = (await J(req)).hashes; need(Array.isArray(l) && l.length <= 5000 && l.every(x => HASH.test(x)), 400, 'Ungültige Anfrage.');
      return { missing: l.filter(x => !db.get('SELECT 1 FROM blobs WHERE household_id=? AND hash=?', h.id, x)) };
    },
  };

  const base = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
  const json = (res, status, o) => { const b = JSON.stringify(o); res.writeHead(status, { ...base, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(b) }); res.end(b); };

  async function api(req, res, url) {
    const k = req.method + ' ' + url.pathname;
    if (open[k]) { if (req.method == 'POST') slow('ip:' + ip(req), 15, 6e4); return json(res, 200, await open[k](req)); }
    const u = userByToken((req.headers.authorization || '').replace(/^Bearer /, ''));
    need(u, 401, 'Bitte melde dich an.');
    if (k == 'POST /api/household/join') slow('ip:' + ip(req), 15, 6e4);
    if (authed[k]) return json(res, 200, await authed[k](req, u, url));
    const m = url.pathname.match(/^\/api\/blobs\/([0-9a-f]{64})$/);
    if (m && req.method == 'GET') {
      const h = myHome(u), b = db.get('SELECT type,size FROM blobs WHERE household_id=? AND hash=?', h.id, m[1]), f = blobPath(h.id, m[1]);
      need(b && existsSync(f), 404, 'Foto nicht gefunden.');
      res.writeHead(200, { ...base, 'Content-Type': b.type, 'Content-Length': statSync(f).size, 'Cache-Control': 'private, max-age=31536000, immutable' });
      return createReadStream(f).on('error', () => res.destroy()).pipe(res);
    }
    if (m && req.method == 'PUT') {
      const h = myHome(u), b = await body(req, 4 * 1024 * 1024), type = imgType(b);
      need(type, 415, 'Nur JPEG, PNG oder WebP.'); need(createHash('sha256').update(b).digest('hex') == m[1], 400, 'Das Foto kam beschädigt an.');
      need(db.get('SELECT COALESCE(SUM(size),0) s FROM blobs WHERE household_id=?', h.id).s + b.length <= QUOTA, 413, 'Der Speicherplatz für Fotos ist voll.');
      const f = blobPath(h.id, m[1]), tmp = `${f}.${newId()}.tmp`;
      await mkdir(path.dirname(f), { recursive: true }); await writeFile(tmp, b); await rename(tmp, f);
      need(db.get('SELECT 1 FROM households WHERE id=?', h.id), 409, 'Den Haushalt gibt es nicht mehr.');
      db.run('INSERT OR IGNORE INTO blobs VALUES(?,?,?,?)', h.id, m[1], type, b.length);
      return json(res, 200, {});
    }
    throw new Fail(404, 'Nicht gefunden.');
  }

  // Liefert auf Wunsch auch die App selbst aus. Nur diese Dateien, nicht das ganze Repo.
  const WEB = /^\/(index\.html|sw\.js|manifest\.webmanifest|[a-z0-9-]+\.png|img\/[\w./-]+\.(jpg|png|webp)|rezepte\/[\w./-]+\.(json|jpg|png|webp))$/;
  const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', webmanifest: 'application/manifest+json', json: 'application/json; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
  async function web(req, res, url) {
    let p; try { p = decodeURIComponent(url.pathname); } catch { throw new Fail(400, 'Ungültige Adresse.'); }
    if (p == '/') p = '/index.html';
    need(webDir && (req.method == 'GET' || req.method == 'HEAD') && WEB.test(p) && !p.includes('..'), 404, 'Nicht gefunden.');
    const b = await readFile(path.join(webDir, p)).catch(() => { throw new Fail(404, 'Nicht gefunden.'); });
    const tag = `"${createHash('sha256').update(b).digest('base64url').slice(0, 20)}"`, head = { ...base, ETag: tag, 'Cache-Control': 'no-cache', 'X-Frame-Options': 'DENY' };
    if (req.headers['if-none-match'] == tag) { res.writeHead(304, head); return res.end(); }
    res.writeHead(200, { ...head, 'Content-Type': MIME[p.split('.').pop()], 'Content-Length': b.length }); res.end(req.method == 'HEAD' ? undefined : b);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x'), o = req.headers.origin;
      if (!url.pathname.startsWith('/api/')) return await web(req, res, url);
      if (o && allowed.has(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); }
      if (req.method == 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET,POST,PUT', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Max-Age': '86400' }); return res.end(); }
      await api(req, res, url);
    } catch (e) {
      if (!(e instanceof Fail)) log(`Fehler bei ${req.method} ${req.url.split('?')[0]}: ${e.stack}`);
      if (res.headersSent) return res.destroy();
      json(res, e.status || 500, { error: e instanceof Fail ? e.message : 'Auf dem Server ist etwas schiefgelaufen.' });
      if (!req.complete) req.destroy();
    }
  });

  // Live-Kanal: Der Anmeldeschlüssel kommt als erste Nachricht, damit er in keinem Log steht.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {});
    const o = req.headers.origin;
    if (req.url != '/api/live' || (o && !allowed.has(o))) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    wss.handleUpgrade(req, sock, head, ws => {
      ws.on('error', () => {}); ws.alive = true; ws.on('pong', () => { ws.alive = true; });
      const t = setTimeout(() => ws.close(4000), 1e4);
      ws.once('message', m => {
        clearTimeout(t);
        let u = null; try { u = userByToken(JSON.parse(m).token); } catch { /* unten abgefangen */ }
        const h = u && membership(u.id); if (!h) return ws.close(4001);
        Object.assign(ws, { uid: u.id, hid: h.id, sess: u.hash });
        if (!rooms.has(h.id)) rooms.set(h.id, new Set());
        rooms.get(h.id).add(ws); send(ws, { t: 'hello', seq: h.seq }); presence(h.id);
      });
      ws.on('close', () => { clearTimeout(t); const s = rooms.get(ws.hid); if (!s) return; s.delete(ws); if (s.size) presence(ws.hid); else rooms.delete(ws.hid); });
    });
  });
  const beat = setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 3e4);
  const tidy = setInterval(() => { db.run('DELETE FROM sessions WHERE expires<?', Date.now()); db.run('DELETE FROM codes WHERE expires<?', Date.now()); }, DAY / 4);

  return {
    server, db, setupToken: () => setupToken,
    close: () => new Promise(r => { clearInterval(beat); clearInterval(tidy); wss.clients.forEach(w => w.terminate()); server.close(() => { db.close(); r(); }); server.closeAllConnections(); }),
  };
}
