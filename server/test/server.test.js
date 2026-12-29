import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { backup } from '../src/backup.js';

const start = async (o = {}) => {
  const dataDir = o.dataDir || mkdtempSync(path.join(os.tmpdir(), 'rp-')), app = createApp({ dataDir, origins: ['https://app.test'], log: () => {}, limits: false, ...o });
  await new Promise(r => app.server.listen(0, r)); const url = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (m, p, t, b, h = {}) => { const r = await fetch(url + '/api/' + p, { method: m, headers: { ...(t ? { Authorization: 'Bearer ' + t } : {}), ...h }, body: b instanceof Buffer ? b : b && JSON.stringify(b) }); const x = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(x); } catch { /* Bild */ } return { status: r.status, j, x, h: r.headers }; };
  return { app, url, call, dataDir };
};
const PW = 'sehr-geheim-123';
const S = await start(), { call } = S;
after(() => S.app.close());
let nico, anna, eva, hh, ep;

test('Einrichtung nur mit Link und nur einmal', async () => {
  const code = S.app.setupToken();
  assert.equal((await call('POST', 'setup', null, { code: 'x', name: 'N', email: 'n@x.de', password: PW })).status, 403);
  assert.equal((await call('POST', 'setup', null, { code, name: 'N', email: 'n@x.de', password: 'kurz' })).status, 400);
  const r = await call('POST', 'setup', null, { code, name: 'Nico', email: 'N@x.de', password: PW });
  assert.equal(r.status, 200); assert.equal(r.j.user.admin, true); assert.equal(r.j.user.email, 'n@x.de'); nico = r.j.token;
  assert.equal((await call('POST', 'setup', null, { code, name: 'B', email: 'b@x.de', password: PW })).status, 403);
});
test('Ohne Anmeldung oder Code geht nichts', async () => {
  assert.equal((await call('GET', 'me')).status, 401); assert.equal((await call('GET', 'sync', 'falsch')).status, 401);
  assert.equal((await call('POST', 'register', null, { code: 'AAAA-BBBB-CCCC', name: 'X', email: 'x@x.de', password: PW })).status, 404);
  assert.equal((await call('POST', 'login', null, { email: 'n@x.de', password: 'falsch-falsch' })).status, 401);
  assert.equal((await call('POST', 'login', null, { email: 'gibtsnicht@x.de', password: PW })).status, 401);
});
test('Haushalt erstellen, Einladung gilt genau einmal', async () => {
  const h = await call('POST', 'household', nico, { name: 'Zuhause' }); assert.equal(h.j.household.role, 'owner'); hh = h.j.household.id;
  assert.equal((await call('POST', 'household', nico, { name: 'Zwei' })).status, 409);
  const code = (await call('POST', 'household/invite', nico, {})).j.code; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const r = await call('POST', 'register', null, { code: code.toLowerCase().replace(/-/g, ' '), name: 'Anna', email: 'a@x.de', password: PW });
  assert.equal(r.j.household.id, hh); assert.equal(r.j.household.members.length, 2); anna = r.j.token;
  assert.equal((await call('POST', 'register', null, { code, name: 'C', email: 'c@x.de', password: PW })).status, 404);
  assert.equal((await call('POST', 'invite', anna, {})).status, 403);
  const k = (await call('POST', 'invite', nico, {})).j.code; eva = (await call('POST', 'register', null, { code: k, name: 'Eva', email: 'e@x.de', password: PW })).j;
  assert.equal(eva.household, null); eva = eva.token;
});
const push = (t, changes, x = {}) => call('POST', 'sync', t, { household: hh, epoch: ep, changes, ...x });
test('Änderungen, Konflikte, Löschen', async () => {
  ep = (await call('GET', 'sync?since=0', nico)).j.epoch;
  let r = await push(nico, [{ id: 'r/a', base: 0, data: { n: 'Suppe' } }, { id: 'p/2027-1-1', base: 0, data: { m: 'a' } }]);
  assert.deepEqual(r.j.results.map(x => x.rev), [1, 2]);
  r = await call('GET', 'sync?since=1', anna); assert.equal(r.j.records.length, 1); assert.equal(r.j.seq, 2);
  assert.equal((await push(anna, [{ id: 'r/a', base: 1, data: { n: 'Eintopf' } }])).j.results[0].rev, 3);
  assert.deepEqual((await push(nico, [{ id: 'r/a', base: 1, data: { n: 'Brühe' } }])).j.results[0], { id: 'r/a', conflict: true });
  await push(nico, [{ id: 'r/a', base: 3, data: null }]);
  assert.equal((await call('GET', 'sync?since=3', anna)).j.records[0].data, null);
  assert.equal((await push(nico, [{ id: 'X', base: 0, data: {} }])).status, 400);
  assert.equal((await push(nico, [], { epoch: 'alt' })).status, 409);
});
test('Fremde Haushalte sehen nichts', async () => {
  assert.equal((await call('GET', 'sync?since=0', eva)).status, 409);
  const h2 = (await call('POST', 'household', eva, { name: 'Andere' })).j.household;
  assert.equal((await call('GET', 'sync?since=0', eva)).j.records.length, 0);
  assert.equal((await push(eva, [{ id: 'r/a', base: 0, data: {} }])).status, 409);
  const b = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('foto')]), f = createHash('sha256').update(b).digest('hex');
  assert.deepEqual((await call('POST', 'blobs/missing', nico, { hashes: [f] })).j.missing, [f]);
  assert.equal((await call('PUT', 'blobs/' + f, nico, b)).status, 200); assert.deepEqual((await call('POST', 'blobs/missing', nico, { hashes: [f] })).j.missing, []);
  assert.deepEqual((await call('GET', 'blobs/' + f, anna)).x, b); assert.equal((await call('GET', 'blobs/' + f, eva)).status, 404);
  assert.equal((await call('PUT', 'blobs/' + '0'.repeat(64), nico, b)).status, 400);
  const svg = Buffer.from('<svg onload=alert(1)>'); assert.equal((await call('PUT', 'blobs/' + createHash('sha256').update(svg).digest('hex'), nico, svg)).status, 415);
  const me = (await call('GET', 'me', nico)).j; assert.equal((await call('POST', 'household/remove', eva, { user: me.user.id })).status, 404);
  await call('POST', 'household/remove', eva, {}); assert.equal(S.app.db.get('SELECT COUNT(*) c FROM households WHERE id=?', h2.id).c, 0);
});
const socket = (t, o) => new Promise(res => { const w = new WebSocket(S.url.replace('http', 'ws') + '/api/live', o ? { origin: o } : {}), msgs = []; w.on('open', () => w.send(JSON.stringify({ token: t }))); w.on('message', m => msgs.push(JSON.parse(m))); w.on('error', () => res({ err: 1 })); w.on('close', c => { msgs.closed = c; }); setTimeout(() => res({ w, msgs }), 150); });
const nap = ms => new Promise(r => setTimeout(r, ms));
test('Live-Kanal meldet Änderungen nur im Haushalt und trennt Entfernte', async () => {
  const a = await socket(anna), x = await socket('falsch'), o = await socket(anna, 'https://boese.test');
  assert.equal(a.msgs[0].t, 'hello'); assert.equal(x.msgs.closed, 4001); assert.ok(o.err);
  await push(nico, [{ id: 'c/x', base: 0, data: { v: 1 } }], { device: 'D1' }); await nap(50);
  assert.deepEqual(a.msgs.filter(m => m.t == 'change').map(m => m.from), ['D1']);
  const me = (await call('GET', 'me', anna)).j; assert.equal((await call('POST', 'household/remove', nico, { user: me.user.id })).status, 200); await nap(50);
  assert.equal(a.msgs.closed, 4001); assert.equal((await call('GET', 'sync?since=0', anna)).status, 409);
});
test('Verwaltung geht über, wenn der Besitzer geht', async () => {
  const code = (await call('POST', 'household/invite', nico, {})).j.code;
  assert.equal((await call('POST', 'household/join', anna, { code })).j.household.role, 'member');
  await call('POST', 'household/remove', nico, {}); assert.equal((await call('GET', 'me', anna)).j.household.role, 'owner');
});
test('Passwort-Code meldet alte Geräte ab', async () => {
  const code = (await call('POST', 'reset-code', nico, { email: 'a@x.de' })).j.code, r = await call('POST', 'reset', null, { code, password: 'ganz-neu-4567' });
  assert.equal(r.status, 200); assert.equal((await call('GET', 'me', anna)).status, 401); anna = r.j.token;
  assert.equal((await call('POST', 'login', null, { email: 'a@x.de', password: 'ganz-neu-4567' })).status, 200);
});
test('CORS nur für erlaubte Adressen, Bremse greift', async () => {
  assert.equal((await call('GET', 'health', null, null, { Origin: 'https://app.test' })).h.get('access-control-allow-origin'), 'https://app.test');
  assert.equal((await call('GET', 'health', null, null, { Origin: 'https://boese.test' })).h.get('access-control-allow-origin'), null);
  const L = await start({ limits: true }); let last; for (let i = 0; i < 16; i++) last = await L.call('POST', 'register', null, { code: 'x' }); assert.equal(last.status, 429); await L.app.close();
});
test('Sicherung und Wiederherstellung', async () => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'rb-')), f = backup(S.app.db, S.dataDir, out); assert.ok(existsSync(f)); assert.equal(readdirSync(path.join(out, 'blobs', hh)).length, 1);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rr-')); execFileSync('node', ['src/restore.js', f], { env: { ...process.env, DATA_DIR: dir }, cwd: path.join(import.meta.dirname, '..') });
  const N = await start({ dataDir: dir }), r = await N.call('GET', 'sync?since=0', anna); assert.equal(r.status, 200); assert.ok(r.j.records.length); assert.notEqual(r.j.epoch, ep); assert.equal(N.app.setupToken(), null); await N.app.close();
});
