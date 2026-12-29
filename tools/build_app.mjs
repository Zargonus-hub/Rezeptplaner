// Baut index.html: setzt tools/sync-client.js in den Quellstand ein und übersetzt das Skript für alte Safari-Versionen.
// Aufruf: node tools/build_app.mjs <Quell-HTML ohne Sync> <Ziel-HTML>   (braucht: npm i esbuild)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
const [src, out] = process.argv.slice(2), here = path.dirname(new URL(import.meta.url).pathname);
const { transformSync } = createRequire(process.cwd() + '/')('esbuild');
let h = readFileSync(src, 'utf8');
const sub = (a, b) => { const n = h.split(a).length - 1; if (n != 1) throw new Error(`Einbaustelle ${n}x gefunden: ${a.slice(0, 70)}`); h = h.replace(a, () => b); };
const sync = readFileSync(path.join(here, 'sync-client.js'), 'utf8');

sub('\nseed();hist=[];draw();\n', '\n' + sync + '\nseed();hist=[];draw();\n');
// Standard-Rezepte bekommen feste Kennungen, damit zwei Geräte dasselbe Rezept nicht doppelt anlegen.
sub('const R0=JSON.parse(JSON.stringify(R))', "R.forEach(r=>{if(!/^(gr|b)-/.test(r.id||''))r.id='std-'+norm(r.n).replace(/ß/g,'ss').replace(/[^a-z0-9]+/g,'-')});const R0=JSON.parse(JSON.stringify(R))");
sub("tx.objectStore('kv').put(JSON.parse(JSON.stringify(stateObj())),'state');tx.oncomplete=()=>{last=new Date();", "tx.objectStore('kv').put(JSON.parse(JSON.stringify(stateObj())),'state');tx.objectStore('kv').put(SY?JSON.parse(JSON.stringify(SY)):null,'sync');tx.oncomplete=()=>{last=new Date();syncSoon();");
sub('ready=true;if(d&&Array.isArray(d.recipes))applyState(d);else save()})', 'ready=true;if(d&&Array.isArray(d.recipes))applyState(d);else save();await kInit()})');
sub("const a=t.dataset.a,v=t.dataset.v;\nif(a=='close'&&", "const a=t.dataset.a,v=t.dataset.v;\nif(a.indexOf('k-')==0){kAct(a,v||'');return}\nif(a=='close'&&");
sub("else if(a=='reset'){conf=", "else if(a=='reset'&&SY){toast('Verlasse zuerst den Haushalt, sonst wäre bei allen alles weg');return}\nelse if(a=='reset'){conf=");
sub("Sie ersetzt alle Daten auf diesem Gerät.`", "Sie ersetzt alle Daten ${SY?'im ganzen Haushalt, also bei allen Mitgliedern':'auf diesem Gerät'}.`");
sub("const SECS=[['hh','Haushalt'],", "const SECS=[['konto','Konto & Haushalt'],['hh','Personen'],");
sub('<h2 class="sh2" id="set-hh">Haushalt</h2>', '<h2 class="sh2" id="set-konto">Konto & Haushalt</h2>${kCard()}\n<h2 class="sh2" id="set-hh">Personen</h2>');
sub("$('sub').textContent='Haushalt, Regeln, Kategorien, Gänge, Backup'", "$('sub').textContent='Konto, Haushalt, Regeln, Kategorien, Gänge, Backup'");
sub('/* Tablet und Desktop: ganzes Display nutzen */', '.f input[type=email],.f input[type=password]{width:100%;border:1px solid var(--line);border-radius:12px;padding:11px 12px;font:16px inherit;font-family:inherit;color:var(--ink);background:#fff}.kdot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#b0ada5;margin-right:7px}.kdot.on{background:#2f8f5b}.kcode{background:#f8e7ef;border-radius:18px;padding:16px;margin:0 0 12px;text-align:center}.kcode b{display:block;font-size:24px;letter-spacing:1px;margin:6px 0;-webkit-user-select:all;user-select:all}.kcode p{margin:0 0 8px;font-size:13px;color:var(--mut)}\n/* Tablet und Desktop: ganzes Display nutzen */');

if (out.endsWith('.src.html')) writeFileSync(out, h);
else {
  const i = h.lastIndexOf('<script>const IMGS='), j = h.lastIndexOf('</script>');
  const js = transformSync(h.slice(i + 8, j), { target: 'safari11', supported: { destructuring: true } }).code;
  const pre = `window.onerror=function(m,u,l,c){var t=document.getElementById('toast');if(t){t.textContent='Fehler: '+m+' (Zeile '+l+')';t.style.display='block'}};
if(!Array.prototype.flat)Array.prototype.flat=function(d){d=d===undefined?1:d;return d<1?this.slice():this.reduce(function(a,v){return a.concat(Array.isArray(v)?v.flat(d-1):v)},[])};
if(!Array.prototype.flatMap)Array.prototype.flatMap=function(f,t){return this.map(f,t).flat()};
`;
  writeFileSync(out, h.slice(0, i) + '<script>' + pre + js.replace(/<\/script/g, '<\\/script') + h.slice(j));
}
