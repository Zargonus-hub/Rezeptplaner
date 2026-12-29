// ===== Konto, Haushalt und Sync =====
// Quelltext; wird beim Bauen in index.html eingesetzt (innerhalb des App-Skripts, teilt sich dessen Variablen).
// Prinzip: Die App arbeitet weiter nur auf ihrem lokalen Stand. Nach jedem Speichern wird dieser Stand in
// Einzeldatensätze zerlegt und mit der zuletzt abgeglichenen Fassung (SY.recs) verglichen. Nur Unterschiede gehen raus.
const KDEF = /\.github\.io$/.test(location.hostname) ? '' : location.origin;
let KO = null; // Konto auf diesem Gerät: {srv, token, user, household, dev}
let SY = null; // Abgleich: {household, epoch, seq, recs:{id:{r:Fassung, d:Daten|null, x:1 wenn lokal nicht darstellbar}}}
let KF = { m: '', srv: KDEF, code: '', name: '', email: '', pw: '', hn: '', re: '', old: '' }, kErr = '', kBusy = 0, kCode = null;
let ws = null, wsT = null, wsWait = 2000, online_ = [], syT = null, syRun = false, syAgain = false, sySt = '', syAt = null, late = false, syFail = 0;
const DEV = Math.random().toString(36).slice(2);

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const canon = v => Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : v && typeof v == 'object' ? '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : JSON.stringify(v === undefined ? null : v);
const same = (a, b) => a === b || canon(a) === canon(b);

// ---------- Fotos: Daten-URL <-> Prüfsumme ----------
const imgH = new Map(), imgU = new Map();
const isPic = u => typeof u == 'string' && u.indexOf('data:image/') == 0;
const u2b = u => { const s = atob(u.slice(u.indexOf(',') + 1)), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b };
const picsOf = r => [r.img, ...(r.st || []), ...(r.ss || []).map(s => s.img)].filter(isPic);
const refsOf = d => d ? [d.img, ...(d.st || []), ...(d.ss || []).map(s => s.img)].filter(x => typeof x == 'string' && x.indexOf('#') == 0) : [];
async function hashPics() {
  for (const u of R.flatMap(picsOf)) if (!imgH.has(u)) {
    const h = '#' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', u2b(u)))].map(x => x.toString(16).padStart(2, '0')).join('');
    imgH.set(u, h); imgU.set(h, u);
  }
}
const mapPics = (r, f) => { const o = { ...r }; if (o.img) o.img = f(o.img); if (o.st) o.st = o.st.map(f).filter(Boolean); if (o.ss) o.ss = o.ss.map(s => { const y = { ...s }; if (y.img) y.img = f(y.img); if (!y.img) delete y.img; return y }); if (!o.img) delete o.img; return o };

// ---------- Stand -> Einzeldatensätze ----------
function split() {
  const o = {}, rid = i => i != null && R[i] ? R[i].id : undefined;
  const pick = (x, ks) => { const y = {}; ks.forEach(k => { if (x[k] != null && x[k] !== '') y[k] = x[k] }); return y };
  R.forEach(r => { const d = mapPics(r, u => isPic(u) ? imgH.get(u) : u), y = {}; Object.keys(d).forEach(k => { if (k != 'id' && k != 'v0' && d[k] !== undefined && d[k] !== '' && d[k] !== false) y[k] = d[k] }); o['r/' + r.id] = y });
  Object.keys(plan).forEach(k => { if (plan[k] == null) return; const y = { m: rid(plan[k]) }; if (side[k] != null) y.s = rid(side[k]); if (lock[k]) y.l = 1; o['p/' + k] = y });
  SH.lists.forEach((l, i) => { const y = { n: l.n, o: i }; if (l.al) y.al = [...l.al]; o['l/' + l.id] = y });
  Object.keys(SH.own).forEach(v => ownList(v).forEach(x => { o['i/' + v + '/' + x.id] = pick(x, ['n', 'p', 'q', 'f']) }));
  Object.keys(SH.chk).forEach(k => { if (SH.chk[k]) o['c/' + k] = { v: 1 } });
  Object.keys(SH.ord).forEach(k => { if (SH.ord[k] && SH.ord[k].length) o['o/' + k] = { v: [...SH.ord[k]] } });
  Object.keys(SH.hist).forEach(k => { o['h/' + k] = { ...SH.hist[k] } });
  o['s/kat'] = { v: [...CATS] }; o['s/regeln'] = { v: RU.map(r => ({ ...r })) }; o['s/personen'] = { n: HP }; o['s/zeit'] = { ...TL };
  o['s/gaenge'] = { v: [...ALG] }; o['s/zuordnung'] = { ...AS }; o['s/preise'] = { ...PR };
  Object.keys(o).forEach(k => { if (k.length > 300) delete o[k] });
  return o;
}

// ---------- Einzeldatensätze -> Stand ----------
function dropRecipe(i) {
  R.splice(i, 1); const f = x => x == null || x < i ? x : x == i ? null : x - 1;
  Object.keys(plan).forEach(k => { const n = f(plan[k]); if (n == null) { delete plan[k]; delete side[k]; delete lock[k] } else plan[k] = n });
  Object.keys(side).forEach(k => { const n = f(side[k]); if (n == null) delete side[k]; else side[k] = n });
  det = f(det); shr = f(shr); if (F && F.edit != null) F.edit = f(F.edit); if (ck) { ck.i = f(ck.i); if (ck.i == null) { ck = null; wakeOff(); cook() } }
}
function put(id, d) {
  const t = id[0], k = id.slice(2);
  if (t == 'r') {
    const i = byId(k); if (!d) { if (i >= 0) dropRecipe(i); return }
    const x = clean(mapPics({ ...d, id: k }, u => u[0] == '#' ? imgU.get(u) || '' : u)); if (i >= 0) R[i] = x; else R.push(x);
  } else if (t == 'p') {
    const m = d ? byId(d.m) : -1, s = d && d.s ? byId(d.s) : -1; delete plan[k]; delete side[k]; delete lock[k];
    if (m >= 0) { plan[k] = m; if (s >= 0) side[k] = s; if (d.l) lock[k] = true }
  } else if (t == 'l') {
    const l = SH.lists.find(x => x.id == k); if (!d) { SH.lists = SH.lists.filter(x => x !== l); if (SH.cur == k) SH.cur = 'w'; return }
    const n = l || { id: k }; n.n = String(d.n || 'Liste'); n.o_ = +d.o || 0; if (Array.isArray(d.al)) n.al = d.al.map(String); if (!l) SH.lists.push(n);
  } else if (t == 'i') {
    const c = k.lastIndexOf('/'), l = ownList(k.slice(0, c)), i = l.findIndex(x => x.id == k.slice(c + 1));
    if (!d) { if (i >= 0) l.splice(i, 1); return }
    const n = { id: k.slice(c + 1), n: String(d.n || ''), p: typeof d.p == 'number' ? d.p : null }; if (d.q) n.q = String(d.q); if (d.f) n.f = String(d.f); if (i >= 0) l[i] = n; else l.push(n);
  } else if (t == 'c') { if (d) SH.chk[k] = 1; else delete SH.chk[k] }
  else if (t == 'o') { if (d && Array.isArray(d.v)) SH.ord[k] = d.v.map(String); else delete SH.ord[k] }
  else if (t == 'h') { if (d) { const y = { n: String(d.n || k), c: +d.c || 0, t: +d.t || 0 }; if (typeof d.p == 'number') y.p = d.p; SH.hist[k] = y } else delete SH.hist[k] }
  else if (t == 's' && d) {
    if (k == 'kat' && Array.isArray(d.v)) { CATS.splice(0, CATS.length, ...d.v.map(String)); ['Hauptspeise', BE, PH, GR].forEach(c => { if (!CATS.includes(c)) CATS.push(c) }) }
    else if (k == 'regeln' && Array.isArray(d.v)) RU = d.v.filter(r => r && OPS[r.op] && r.c).map(r => ({ op: r.op, n: Math.max(0, Math.min(7, +r.n || 0)), c: String(r.c) }));
    else if (k == 'personen') HP = Math.max(1, Math.min(20, Math.trunc(+d.n) || 2));
    else if (k == 'zeit' && TLD[d.d]) TL = { d: d.d, n: Math.max(5, Math.min(240, +d.n || 30)) };
    else if (k == 'gaenge' && Array.isArray(d.v) && d.v.length) ALG = d.v.map(String);
    else if (k == 'zuordnung') { AS = {}; Object.keys(d).forEach(x => { AS[x] = String(d[x]) }) }
    else if (k == 'preise') { PR = {}; Object.keys(d).forEach(x => { if (typeof d[x] == 'number' && d[x] >= 0) PR[x] = d[x] }) }
  }
}
function putAll(m) {
  const O = 'rslpicoh', ids = Object.keys(m).sort((a, b) => O.indexOf(a[0]) - O.indexOf(b[0]) || (m[a] && m[b] ? 0 : m[a] ? 1 : -1));
  ids.forEach(id => put(id, m[id])); if (ids.some(i => i[0] == 'r' || i[0] == 'p')) hist = [];
  if (ids.some(i => i[0] == 'l')) SH.lists.sort((a, b) => (a.o_ == null ? 99 : a.o_) - (b.o_ == null ? 99 : b.o_)); SH.lists.forEach(l => delete l.o_);
  R.forEach(r => r.c.forEach(c => { if (!CATS.includes(c)) CATS.push(c) })); setM(); syncAL();
}

// ---------- Zusammenführen: Grundlage b, hier geändert l, vom Server s ----------
function mergeVal(b, l, s) {
  if (same(l, b)) return s; if (same(s, b) || same(l, s)) return l;
  const strs = x => Array.isArray(x) && x.every(y => typeof y == 'string');
  if (strs(l) && strs(s)) { const B = strs(b) ? b : []; return [...s.filter(x => l.includes(x) || !B.includes(x)), ...l.filter(x => !s.includes(x) && !B.includes(x))] }
  return l;
}
function merge(b, l, s, fresh) {
  if (same(l, s)) return s;
  if (l == null) return b == null || same(b, s) ? (b == null ? s : null) : s; // hier gelöscht, dort bearbeitet: Bearbeitung bleibt
  if (s == null) return fresh || same(b, l) ? null : l; // dort gelöscht, hier bearbeitet: Bearbeitung bleibt
  const B = b || {}, o = {};
  new Set([...Object.keys(l), ...Object.keys(s)]).forEach(k => {
    const v = b == null ? (has(s, k) ? s[k] : l[k]) : mergeVal(B[k], l[k], s[k]); if (v !== undefined) o[k] = v;
  });
  return o;
}

// ---------- Server ----------
async function call(m, p, b, raw) {
  const ac = window.AbortController ? new AbortController() : null, to = setTimeout(() => ac && ac.abort(), 30000);
  let r; try {
    r = await fetch(((KO && KO.srv) || KF.srv) + '/api/' + p, { method: m, cache: 'no-store', signal: ac ? ac.signal : undefined, headers: { ...(KO && KO.token ? { Authorization: 'Bearer ' + KO.token } : {}), ...(b && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? b : b ? JSON.stringify(b) : undefined });
    if (raw == 'get' && r.ok) return await r.blob();
    const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || 'Der Server antwortet nicht richtig.'); e.status = r.status; throw e } return j;
  } catch (e) { if (e.status) throw e; const x = new Error('Der Server ist gerade nicht erreichbar.'); x.off = 1; throw x } finally { clearTimeout(to) }
}
async function pool(l, f) { l = [...l]; await Promise.all([1, 2, 3].map(async () => { while (l.length) await f(l.shift()) })) }
async function getPics(refs) {
  await pool([...new Set(refs)].filter(h => !imgU.has(h)), async h => {
    let b; try { b = await call('GET', 'blobs/' + h.slice(1), null, 'get') } catch (e) { if (e.status == 404) return; throw e }
    const u = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b) }); imgU.set(h, u); imgH.set(u, h);
  });
}
async function sendPics(refs) {
  refs = [...new Set(refs)]; if (!refs.length) return;
  const { missing } = await call('POST', 'blobs/missing', { hashes: refs.map(h => h.slice(1)) });
  await pool(missing, async h => { const u = imgU.get('#' + h); if (u) await call('PUT', 'blobs/' + h, new Blob([u2b(u)]), 'put') });
}

// ---------- Speichern: Stand und Abgleich immer in einem Zug, sonst könnten sie nach einem Absturz auseinanderlaufen ----------
function saveNow() {
  return new Promise((res, rej) => {
    if (!idb) return res(); clearTimeout(st);
    const tx = idb.transaction('kv', 'readwrite'), s = tx.objectStore('kv'); s.put(JSON.parse(JSON.stringify(stateObj())), 'state'); s.put(SY ? JSON.parse(JSON.stringify(SY)) : null, 'sync');
    tx.oncomplete = () => { last = new Date(); res() }; tx.onerror = tx.onabort = () => rej(tx.error || new Error('Speichern fehlgeschlagen'));
  });
}
const kvPut = (k, v) => new Promise(res => { if (!idb) return res(); const tx = idb.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = tx.onerror = tx.onabort = res });
const kvGet = k => new Promise(res => { if (!idb) return res(null); const q = idb.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null) });
const saveKO = () => kvPut('konto', KO ? JSON.parse(JSON.stringify(KO)) : null);

// ---------- Abgleich ----------
const typing = () => { const e = document.activeElement; return !!(e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)) };
const busyUI = () => !!(F || typing() || sd || lp || (dg && dg.on) || $('sh').classList.contains('on'));
function redraw() { if (busyUI()) { late = true; return } late = false; const y = $('m').scrollTop; draw(); $('m').scrollTop = y }
setInterval(() => { if (late && !busyUI()) redraw() }, 700);
function status(s) { sySt = s; const e = $('kst'); if (e) e.innerHTML = kStatus() }
function syncSoon(ms) { if (!SY || !KO || !KO.token) return; clearTimeout(syT); syT = setTimeout(sync, ms == null ? 250 : ms) }

async function sync() {
  if (!SY || !KO || !KO.token || !ready) return; if (syRun) { syAgain = true; return }
  if (conf) { syncSoon(1500); return } // offene Rückfragen merken sich Listenplätze
  syRun = true; syAgain = false; status('run');
  const S = SY; let applied = false;
  try {
    for (let n = 0; n < 6; n++) {
      // 1. Neues holen
      let seq = S.seq, inc = {}, more = true, epoch = S.epoch;
      while (more) {
        const a = await call('GET', 'sync?since=' + seq); if (SY !== S) return;
        if (a.household != S.household) { await refreshMe(); return }
        if (epoch != a.epoch) { epoch = a.epoch; S.epoch = epoch; S.recs = {}; S.seq = 0; if (seq) { seq = 0; inc = {}; continue } }
        a.records.forEach(r => { inc[r.id] = r }); seq = a.seq; more = a.more;
      }
      const ids = Object.keys(inc).filter(id => !(S.recs[id] && S.recs[id].r >= inc[id].rev));
      await getPics([].concat(...ids.map(i => refsOf(inc[i].data)))); await hashPics(); if (SY !== S) return;
      if (conf) { syncSoon(1500); return }
      // Ab hier bis zum Speichern ohne Unterbrechung
      const now = split(), todo = {};
      ids.forEach(id => {
        const o = S.recs[id], b = o && !o.x ? o.d : null, l = has(now, id) ? now[id] : null, s = inc[id].data;
        const v = o && o.x ? s : merge(b, l, s, !o); if (!same(v, l)) todo[id] = v; S.recs[id] = { r: inc[id].rev, d: s };
      });
      if (ids.length) Object.keys(S.recs).forEach(id => { const o = S.recs[id]; if (o.x && !has(todo, id)) todo[id] = o.d });
      S.seq = seq;
      if (Object.keys(todo).length) {
        putAll(todo); applied = true; const after = split();
        // Was die App anders oder gar nicht darstellt, gilt nicht als eigene Änderung.
        Object.keys(todo).forEach(id => { const o = S.recs[id]; if (!o || !same(todo[id], o.d)) return; if (has(after, id)) { o.d = after[id]; delete o.x } else if (o.d) o.x = 1 });
      }
      if (ids.length) await saveNow(); if (SY !== S) return;
      if (applied) redraw();
      // 2. Eigene Änderungen schicken
      await hashPics(); if (SY !== S) return; const cur_ = split(), ch = [];
      Object.keys(cur_).forEach(id => { const o = S.recs[id]; if (!o || o.x || !same(o.d, cur_[id])) ch.push({ id, base: o ? o.r : 0, data: cur_[id] }) });
      Object.keys(S.recs).forEach(id => { const o = S.recs[id]; if (o.d && !o.x && !has(cur_, id)) ch.push({ id, base: o.r, data: null }) });
      if (!ch.length) break;
      ch.sort((a, b) => 'rslpicoh'.indexOf(a.id[0]) - 'rslpicoh'.indexOf(b.id[0]));
      await sendPics([].concat(...ch.map(c => refsOf(c.data)))); let clash = false;
      for (let i = 0; i < ch.length; i += 200) {
        const part = ch.slice(i, i + 200), a = await call('POST', 'sync', { household: S.household, epoch: S.epoch, device: DEV, changes: part }); if (SY !== S) return;
        a.results.forEach((r, k) => { if (r.conflict) clash = true; else { S.recs[r.id] = { r: r.rev, d: part[k].data }; if (r.rev == S.seq + 1) S.seq = r.rev } });
      }
      await saveNow(); if (!clash && !syAgain) break; syAgain = false;
    }
    syAt = new Date(); syFail = 0; status('ok'); live();
  } catch (e) {
    if (SY !== S) return;
    if (e.status == 401) { signedOut(); return }
    if (e.status == 409) { await refreshMe(); }
    syFail++; status(e.off ? 'off' : 'err:' + e.message); syncSoon(Math.min(3e5, 5000 * Math.pow(2, Math.min(6, syFail))));
  } finally { syRun = false; if (syAgain) syncSoon(100) }
}

// ---------- Live-Kanal ----------
function live() {
  if (ws || !SY || !KO || !KO.token || document.hidden || !window.WebSocket) return;
  let w; try { w = new WebSocket(KO.srv.replace(/^http/, 'ws') + '/api/live') } catch (e) { return }
  ws = w; w.onopen = () => w.send(JSON.stringify({ token: KO.token }));
  w.onmessage = e => {
    if (ws !== w) return; let m; try { m = JSON.parse(e.data) } catch (x) { return }
    if (m.t == 'hello') { wsWait = 2000; if (SY && m.seq != SY.seq) syncSoon(0) } else if (m.t == 'change') { if (m.from != DEV) syncSoon(0) }
    else if (m.t == 'online') { online_ = m.ids || []; status(sySt) } else if (m.t == 'members' || m.t == 'bye') refreshMe();
  };
  w.onclose = () => { if (ws !== w) return; ws = null; online_ = []; status(sySt); clearTimeout(wsT); wsT = setTimeout(() => { live(); syncSoon(0) }, wsWait); wsWait = Math.min(6e4, wsWait * 2) };
}
function unlive() { clearTimeout(wsT); const w = ws; ws = null; online_ = []; if (w) w.close() }
document.addEventListener('visibilitychange', () => { if (document.hidden) { unlive(); if (SY) syncSoon(0) } else { wsWait = 2000; syncSoon(0); live() } });
window.addEventListener('online', () => { wsWait = 2000; syncSoon(0); live() });
setInterval(() => { if (!document.hidden && (!ws || ws.readyState != 1)) syncSoon(0) }, 60000);

// ---------- Konto und Haushalt ----------
function detach() { unlive(); clearTimeout(syT); SY = null; sySt = ''; syFail = 0 }
function signedOut() { detach(); KO = KO && { srv: KO.srv, email: KO.user && KO.user.email || KO.email }; KF.m = 'login'; KF.email = KO && KO.email || ''; saveKO(); saveNow(); toast('Bitte melde dich neu an'); redraw() }
async function refreshMe() {
  try {
    const m = await call('GET', 'me'); if (!KO) return; const was = KO.household && KO.household.id; KO.user = m.user; KO.household = m.household; saveKO();
    if (SY && (!m.household || m.household.id != SY.household)) { detach(); await saveNow(); if (was && !m.household) toast('Du bist nicht mehr im Haushalt. Deine Daten bleiben auf diesem Gerät.') }
    redraw();
  } catch (e) { if (e.status == 401) signedOut() }
}
async function signedIn(a) { KO = { srv: KF.srv, token: a.token, user: a.user, household: a.household }; KF.pw = KF.old = ''; KF.m = ''; await saveKO() }
// Neuer Haushalt: Der Stand dieses Geräts wird zum gemeinsamen Stand.
async function startNew() { SY = { household: KO.household.id, epoch: '', seq: 0, recs: {} }; await saveNow(); syncSoon(0) }
// Beitreten: Stand des Haushalts übernehmen, eigene Rezepte mitnehmen, alten Stand auf dem Gerät aufheben.
async function adopt() {
  const probe = await call('GET', 'sync?since=0'); if (!probe.records.length) return startNew();
  await kvPut('vorher', JSON.parse(JSON.stringify(stateObj()))); KO.vorher = Date.now(); await saveKO();
  const std = new Set(R0.map(r => r.n.toLowerCase())), mine = R.filter(r => !std.has(r.n.toLowerCase()));
  // Erst alles laden, dann in einem Schritt umschalten: Bricht das Laden ab, bleibt das Gerät unverändert.
  let seq = probe.seq, more = probe.more, recs = probe.records; while (more) { const a = await call('GET', 'sync?since=' + seq); recs = recs.concat(a.records); seq = a.seq; more = a.more }
  const L = {}; recs.forEach(r => { L[r.id] = r }); await getPics([].concat(...Object.keys(L).map(k => refsOf(L[k].data)))); await hashPics();
  R.splice(0, R.length); plan = {}; side = {}; lock = {}; hist = []; det = null; F = null; SH = { chk: {}, own: {}, ord: {}, mode: SH.mode, lists: [], cur: 'w', hist: {} }; CATS.splice(0, CATS.length); AS = {}; PR = {};
  const m = {}; Object.keys(L).forEach(k => { m[k] = L[k].data }); putAll(m);
  const S = { household: KO.household.id, epoch: probe.epoch, seq, recs: {} }, a = split(); Object.keys(L).forEach(k => { const d = L[k].data; S.recs[k] = { r: L[k].rev, d: d && has(a, k) ? a[k] : d }; if (d && !has(a, k)) S.recs[k].x = 1 });
  const names = new Set(R.map(r => r.n.toLowerCase())), ids = new Set(R.map(r => r.id)); let n = 0;
  mine.forEach(r => { if (names.has(r.n.toLowerCase())) return; if (ids.has(r.id) || S.recs['r/' + r.id]) r.id = newId(); R.push(r); n++ });
  R.forEach(r => r.c.forEach(c => { if (!CATS.includes(c)) CATS.push(c) })); setM(); SY = S; await saveNow(); syncSoon(0);
  toast(n ? `Willkommen! ${n} eigene ${n == 1 ? 'Rezept' : 'Rezepte'} mitgenommen` : 'Willkommen im Haushalt!');
}
const ADOPTM = 'Dieses Gerät übernimmt Rezepte, Plan und Einkaufslisten des Haushalts. Rezepte, die du selbst angelegt hast, kommen dazu. Der jetzige Stand wird vorher auf dem Gerät aufgehoben.';
const cleanSrv = s => { s = s.trim().replace(/\/+$/, ''); if (s && !/^https?:\/\//.test(s)) s = 'https://' + s; return s };
const invLink = c => location.origin + location.pathname + '#einladung=' + c + (KO.srv != location.origin ? '&server=' + encodeURIComponent(KO.srv) : '');
async function kDo(fn) { if (kBusy) return; kBusy = 1; kErr = ''; draw(); try { await fn() } catch (e) { kErr = e.message || 'Das hat nicht geklappt.'; if (e.status == 401 && KO && KO.token) signedOut() } kBusy = 0; draw(); sheet() }
const ask = (t, m, ok, go) => { conf = { t, m, ok, go: () => { kDo(go) } }; sheet() };
function kAct(a, v) {
  if (a == 'k-mode') { KF.m = v; kErr = ''; draw(); return }
  if (a == 'k-login') kDo(async () => { KF.srv = cleanSrv(KF.srv); KO = null; await signedIn(await call('POST', 'login', { email: KF.email, password: KF.pw })) });
  else if (a == 'k-reg') kDo(async () => { KF.srv = cleanSrv(KF.srv); KO = null; const a = await call('POST', KF.setup ? 'setup' : 'register', { code: KF.setup || KF.code, name: KF.name, email: KF.email, password: KF.pw }); KF.code = KF.setup = ''; await signedIn(a); if (KO.household) await adopt() });
  else if (a == 'k-reset') kDo(async () => { KF.srv = cleanSrv(KF.srv); KO = null; const a = await call('POST', 'reset', { code: KF.code, password: KF.pw }); KF.code = ''; await signedIn(a); toast('Neues Passwort gespeichert') });
  else if (a == 'k-logout') ask('Abmelden?', 'Die Daten bleiben auf diesem Gerät, werden aber nicht mehr abgeglichen, bis du dich wieder anmeldest.', 'Abmelden', async () => { try { await call('POST', 'logout', {}) } catch (e) { /* offline: Schlüssel wird trotzdem vergessen */ } detach(); KO = { srv: KO.srv, email: KO.user.email }; KF.m = ''; KF.srv = KO.srv; KF.email = KO.email; await saveKO(); await saveNow() });
  else if (a == 'k-new') kDo(async () => { const m = await call('POST', 'household', { name: KF.hn }); KO.household = m.household; await saveKO(); await startNew(); toast(`Haushalt „${m.household.name}“ erstellt`) });
  else if (a == 'k-join') ask('Haushalt beitreten?', ADOPTM, 'Beitreten', async () => { const m = await call('POST', 'household/join', { code: KF.code }); KF.code = ''; KO.household = m.household; await saveKO(); await adopt() });
  else if (a == 'k-adopt') ask('Haushalt laden?', ADOPTM, 'Laden', adopt);
  else if (a == 'k-inv') kDo(async () => { const c = (await call('POST', 'household/invite', {})).code; kCode = { c, t: `Einladung in „${KO.household.name}“`, m: '7 Tage gültig, für eine Person.', l: 1 } });
  else if (a == 'k-acc') kDo(async () => { const c = (await call('POST', 'invite', {})).code; kCode = { c, t: 'Einladung für ein neues Konto', m: 'Für Leute mit eigenem Haushalt. 7 Tage gültig, für eine Person.', l: 1 } });
  else if (a == 'k-rcode') kDo(async () => { const c = (await call('POST', 'reset-code', { email: KF.re })).code; kCode = { c, t: 'Passwort-Code für ' + KF.re, m: 'Einen Tag gültig. Die Person tippt unter „Anmelden“ auf „Passwort vergessen“ und gibt ihn ein.' }; KF.re = '' });
  else if (a == 'k-codex') { kCode = null; draw() }
  else if (a == 'k-share') { const t = kCode.l ? `Komm in den Rezeptplaner: ${invLink(kCode.c)}\nOder in der App unter Einstellungen den Code eingeben: ${kCode.c}` : kCode.c; if (navigator.share) navigator.share({ text: t }).catch(() => { }); else if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('Kopiert')) }
  else if (a == 'k-kick') { const p = KO.household.members.find(x => x.id == v); ask('Aus dem Haushalt entfernen?', `${p.name} sieht danach keine Änderungen mehr. Was schon auf den Geräten liegt, bleibt dort.`, 'Entfernen', async () => { await call('POST', 'household/remove', { user: v }); await refreshMe() }) }
  else if (a == 'k-leave') { const solo = KO.household.members.length == 1; ask('Haushalt verlassen?', 'Rezepte, Plan und Listen bleiben auf diesem Gerät. ' + (solo ? 'Du bist die letzte Person, deshalb wird der Haushalt auf dem Server gelöscht.' : 'Die anderen behalten den Haushalt.'), 'Verlassen', async () => { await sync(); const m = await call('POST', 'household/remove', {}); detach(); KO.household = m.household; await saveKO(); await saveNow(); toast('Haushalt verlassen') }) }
  else if (a == 'k-back') ask('Früheren Stand zurückholen?', 'Lädt den Stand, den dieses Gerät vor dem Beitritt hatte. Was jetzt auf dem Gerät ist, wird ersetzt.', 'Zurückholen', async () => { const d = await kvGet('vorher'); if (!d) throw new Error('Kein früherer Stand vorhanden.'); applyState(d); await saveNow() });
  else if (a == 'k-sync') { syFail = 0; syncSoon(0) }
  else if (a == 'k-pw') kDo(async () => { await call('POST', 'password', { old: KF.old, password: KF.pw }); KF.old = KF.pw = ''; KF.m = ''; toast('Passwort geändert, andere Geräte sind abgemeldet') });
}
document.addEventListener('input', e => { const k = e.target.dataset && e.target.dataset.kf; if (k) KF[k] = e.target.value });

function kStatus() {
  const hm = d => d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), o = KO && KO.household ? KO.household.members.filter(m => online_.includes(m.id) && m.id != KO.user.id).map(m => m.n || m.name) : [];
  const t = sySt == 'run' ? 'Wird abgeglichen …' : sySt == 'ok' ? 'Abgeglichen um ' + hm(syAt) + ' Uhr' : sySt == 'off' ? 'Offline. Änderungen werden nachgeholt, sobald der Server erreichbar ist.' : sySt.indexOf('err:') == 0 ? 'Abgleich hakt: ' + sySt.slice(4) : 'Noch nicht abgeglichen';
  return `<span class="kdot ${ws && ws.readyState == 1 && sySt != 'off' ? 'on' : ''}"></span>${esc(t)}${o.length ? ' · gerade auch da: ' + esc(o.join(', ')) : ''}`;
}
function kCard() {
  const f = (k, l, ty, ex) => `<label for="k-${k}">${l}</label><input id="k-${k}" data-kf="${k}" type="${ty || 'text'}" value="${esc(KF[k] || '')}" ${ex || ''}>`, dis = kBusy ? 'disabled' : '', err = kErr ? `<p class="err">${esc(kErr)}</p>` : '';
  const btn = (a, l, p, v) => `<button class="btn ${p ? 'p' : ''}" data-a="${a}" ${v ? `data-v="${esc(v)}"` : ''} ${dis}>${l}</button>`, bar = (...b) => `<div class="bar">${b.join('')}</div>`;
  const srv = f('srv', 'Server-Adresse', 'url', 'placeholder="https://rezepte.example.de" autocapitalize="off"'), em = f('email', 'E-Mail', 'email', 'autocomplete="username" autocapitalize="off"');
  const pwn = f('pw', 'Passwort <small>mindestens 10 Zeichen</small>', 'password', 'autocomplete="new-password"');
  const code = kCode ? `<div class="kcode"><small>${esc(kCode.t)}</small><b>${esc(kCode.c)}</b><p>${esc(kCode.m)}</p>${bar(btn('k-codex', 'Fertig'), btn('k-share', 'Teilen', 1))}</div>` : '';
  if (!KO || !KO.token) {
    if (KF.m == 'login') return `<div class="dcard"><h3>Anmelden</h3><div class="f">${srv}${em}${f('pw', 'Passwort', 'password', 'autocomplete="current-password"')}</div>${err}${bar(btn('k-mode', 'Abbrechen', 0, ''), btn('k-login', kBusy ? 'Moment …' : 'Anmelden', 1))}<button class="lnkb" data-a="k-mode" data-v="reset">Passwort vergessen</button></div>`;
    if (KF.m == 'reg') return `<div class="dcard"><h3>${KF.setup ? 'Admin-Konto anlegen' : 'Konto anlegen'}</h3><p>${KF.setup ? 'Das erste Konto auf diesem Server. Es darf andere einladen.' : 'Dafür brauchst du einen Einladungscode. Lädt dich jemand in einen Haushalt ein, bist du danach gleich dabei: ' + ADOPTM}</p><div class="f">${srv}${KF.setup ? '' : f('code', 'Einladungscode', 'text', 'placeholder="ABCD-EFGH-JKLM" autocapitalize="characters" autocomplete="off"')}${f('name', 'Dein Name', 'text', 'autocomplete="given-name"')}${em}${pwn}</div>${err}${bar(btn('k-mode', 'Abbrechen', 0, ''), btn('k-reg', kBusy ? 'Moment …' : 'Konto anlegen', 1))}</div>`;
    if (KF.m == 'reset') return `<div class="dcard"><h3>Neues Passwort</h3><p>Den Passwort-Code bekommst du von der Person, die den Server verwaltet.</p><div class="f">${srv}${f('code', 'Passwort-Code', 'text', 'autocapitalize="characters" autocomplete="off"')}${pwn}</div>${err}${bar(btn('k-mode', 'Abbrechen', 0, ''), btn('k-reset', 'Speichern', 1))}</div>`;
    return `<div class="dcard"><h3>Gemeinsam planen</h3><p>Mit einem Konto teilst du Rezepte, Plan und Einkaufslisten mit deinem Haushalt. Alle Geräte bleiben automatisch auf demselben Stand. Ohne Konto läuft alles weiter wie bisher nur auf diesem Gerät.</p>${bar(btn('k-mode', 'Anmelden', 1, 'login'), btn('k-mode', 'Konto anlegen', 0, 'reg'))}</div>`;
  }
  const u = KO.user, h = KO.household; let x;
  if (!h) x = `<div class="dcard"><h3>Haushalt erstellen</h3><p>Rezepte, Plan und Listen von diesem Gerät werden zum gemeinsamen Stand. Danach lädst du die anderen ein.</p><div class="f">${f('hn', 'Name', 'text', 'placeholder="z. B. Zuhause" maxlength="40"')}</div>${bar(btn('k-new', kBusy ? 'Moment …' : 'Haushalt erstellen', 1))}</div><div class="dcard"><h3>Haushalt beitreten</h3><p>Mit einem Einladungscode von jemandem, der schon dabei ist.</p><div class="f">${f('code', 'Einladungscode', 'text', 'placeholder="ABCD-EFGH-JKLM" autocapitalize="characters" autocomplete="off"')}</div>${bar(btn('k-join', 'Beitreten'))}${KO.vorher ? '<button class="lnkb" data-a="k-back">Stand vor dem Beitritt zurückholen</button>' : ''}</div>`;
  else if (!SY) x = `<div class="dcard"><h3>${esc(h.name)}</h3><p>Dein Konto gehört zu diesem Haushalt. ${ADOPTM}</p>${bar(btn('k-adopt', kBusy ? 'Wird geladen …' : 'Haushalt auf dieses Gerät laden', 1))}</div>`;
  else x = `<div class="dcard"><h3>${esc(h.name)}</h3><p id="kst">${kStatus()}</p>${h.members.map(m => `<div class="rl" style="background:#fff"><span>${esc(m.name)}${m.id == u.id ? ' (du)' : ''}<small style="display:block;font-weight:400;color:var(--mut);font-size:12px">${m.role == 'owner' ? 'verwaltet den Haushalt' : 'Mitglied'}</small></span>${h.role == 'owner' && m.id != u.id ? `<button data-a="k-kick" data-v="${esc(m.id)}" aria-label="${esc(m.name)} entfernen">×</button>` : ''}</div>`).join('')}${bar(btn('k-sync', 'Jetzt abgleichen'), btn('k-inv', 'Person einladen', 1))}<button class="lnkb" data-a="k-leave">Haushalt verlassen</button></div>`;
  const adm = u.admin ? `<div class="dcard"><h3>Server verwalten</h3><p>Nur du als Admin siehst das.</p>${bar(btn('k-acc', 'Konto-Einladung erstellen'))}<div class="f">${f('re', 'Passwort-Code für diese E-Mail', 'email', 'autocapitalize="off" autocomplete="off"')}</div>${bar(btn('k-rcode', 'Passwort-Code erstellen'))}</div>` : '';
  const acc = `<div class="dcard"><h3>${esc(u.name)}</h3><p>${esc(u.email)}<br>Server: ${esc(KO.srv.replace(/^https?:\/\//, ''))}</p>${KF.m == 'pw' ? `<div class="f">${f('old', 'Bisheriges Passwort', 'password', 'autocomplete="current-password"')}${pwn}</div>${bar(btn('k-mode', 'Abbrechen', 0, ''), btn('k-pw', 'Speichern', 1))}` : bar(btn('k-mode', 'Passwort ändern', 0, 'pw'), btn('k-logout', 'Abmelden'))}</div>`;
  return (code || '') + err + x + acc + adm;
}

async function kInit() {
  KO = await kvGet('konto') || null; SY = KO && KO.token && await kvGet('sync') || null; if (KO) { KF.srv = KO.srv || KDEF; KF.email = KO.email || '' }
  const q = {}; location.hash.slice(1).split('&').forEach(p => { const i = p.indexOf('='); if (i > 0) q[p.slice(0, i)] = decodeURIComponent(p.slice(i + 1)) });
  if (q.einladung || q.setup) {
    history.replaceState(null, '', location.pathname + location.search); tab = 'd';
    if (KO && KO.token) KF.code = q.einladung || ''; else { KF.m = 'reg'; KF.code = q.einladung || ''; KF.setup = q.setup || ''; if (q.server) KF.srv = cleanSrv(q.server) }
  }
  if (SY) { syncSoon(0); refreshMe() } if (tab == 'd') draw();
}
// ===== Ende Konto, Haushalt und Sync =====
