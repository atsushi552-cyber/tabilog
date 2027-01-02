'use strict';
// 位置の共有（iPhone など、アプリを入れないスマホ用）。アプリの Share.java と同じ決まり。
// 位置はこのページの中で暗号化してから送る。鍵は招待のリンクの # の後ろにあり、どこにも送られない
(() => {
const $ = i => document.getElementById(i), LS = localStorage;
const HOST = /^([a-z0-9-]+(\.[a-z0-9-]+)?\.firebasedatabase\.app|[a-z0-9-]+\.firebaseio\.com)$/;
const show = i => ['none', 'join', 'main'].forEach(x => { $(x).hidden = x !== i; });
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const to64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const clean = s => { s = String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); return s ? s.slice(0, 12) : 'スマホ'; };
const ago = ms => { const m = Math.floor(Math.max(0, ms) / 60000); return m < 1 ? 'たった今' : m < 60 ? m + ' 分前' : Math.floor(m / 60) + ' 時間前'; };
const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');

const part = location.hash.slice(1).split('~');
if (part.length !== 3 || !HOST.test(part[0]) || !/^[a-z0-9]{32}$/.test(part[1]) || !/^[A-Za-z0-9_-]{43}$/.test(part[2])) { show('none'); return; }
addEventListener('hashchange', () => location.reload());
const [host, id] = part, base = 'https://' + host + '/s/' + id, slot = 'share.' + id;
const key = crypto.subtle.importKey('raw', un64(part[2]), 'AES-GCM', false, ['encrypt', 'decrypt']);
const aad = m => new TextEncoder().encode(id + '/' + m);
let set = JSON.parse(LS.getItem(slot) || 'null'), people = [], mine = null, at = null, watch = null, sent = 0, tried = 0, last = null, sendErr = '', getErr = '', fitted = false, queue = Promise.resolve(), lock = null;
const save = () => LS.setItem(slot, JSON.stringify(set));

async function seal(o) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const e = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad(set.me)}, await key, new TextEncoder().encode(JSON.stringify(o))));
  const b = new Uint8Array(12 + e.length); b.set(iv); b.set(e, 12);
  return to64(b);
}
async function open(m, s) {
  const b = un64(s), d = await crypto.subtle.decrypt({name: 'AES-GCM', iv: b.slice(0, 12), additionalData: aad(m)}, await key, b.slice(12));
  const o = JSON.parse(new TextDecoder().decode(d));
  if (!(Math.abs(o.a) <= 90 && Math.abs(o.o) <= 180 && o.t > 0)) throw new Error('場所');
  return {m, n: clean(o.n), a: o.a, o: o.o, t: o.t};
}
async function call(method, url, body) {
  const r = await fetch(url, {method, body, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined});
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? '中継に断られました' : '中継の返事 ' + r.status);
  return r.json();
}
const why = e => e.name === 'TypeError' || e.name === 'TimeoutError' ? '電波がありません' : e.message;
const dist = (a, b) => Math.hypot((a.a - b.a) * 111320, (a.o - b.o) * 111320 * Math.cos(a.a * Math.PI / 180));

// ---- オン・オフ ----
function begin() {
  if (!navigator.geolocation) { sendErr = 'このブラウザーでは位置が取れません'; paint(); return; }
  set.on = true; set.clear = false; save();
  if (watch === null) watch = navigator.geolocation.watchPosition(p => { mine = {a: p.coords.latitude, o: p.coords.longitude}; at = Date.now(); if (sendErr.startsWith('位置')) sendErr = ''; push(); paint(); },
    e => { if (e.code === 1) { end(); sendErr = '位置情報の許可がありません。iPhone は［設定］→［プライバシーとセキュリティ］→［位置情報サービス］→［Safari］で許可してください'; } else sendErr = '位置が取れません'; paint(); }, {enableHighAccuracy: true, maximumAge: 10000, timeout: 30000});
  awake(); paint();
}
function end() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null; set.on = false; set.clear = true; save(); last = null; sent = 0; tried = 0; sendErr = '';
  if (lock) { lock.release().catch(() => {}); lock = null; }
  wipe(); paint();
}
// 送る・消すは 1 つずつ順番に（消したあとに、前の位置が届かないように）
function wipe() {
  if (!set.clear) return;
  queue = queue.then(async () => { if (!set || !set.clear || set.on) return; try { await call('DELETE', base + '/' + set.me + '.json'); if (!set.on) { set.clear = false; save(); } } catch (e) { /* 次にやり直す */ } paint(); });
  return queue;
}
function push() {
  const t = Date.now(), moved = last ? dist(last, mine) : 1e9;
  if (!set.on || !mine || t - tried < 20000 || (moved < 50 && t - sent < 300000)) return;
  tried = t; const p = mine, when = sendErr.startsWith('位置') ? at : t;
  queue = queue.then(async () => {
    if (!set.on) return;
    try { await call('PUT', base + '/' + set.me + '.json', JSON.stringify(await seal({n: set.name, a: +p.a.toFixed(6), o: +p.o.toFixed(6), t: when}))); last = p; sent = t; sendErr = ''; } catch (e) { sendErr = '送れませんでした：' + why(e); }
    paint();
  });
}
// 共有中は画面が消えないようにする（消えると送れなくなるため）
async function awake() { try { if (set && set.on && navigator.wakeLock && !document.hidden) lock = await navigator.wakeLock.request('screen'); } catch (e) { /* 使えない機種 */ } }

let asking = false;
async function poll() {
  if (!set || document.hidden || asking) return;
  asking = true;
  try {
    const all = await call('GET', base + '.json') || {}, l = [];
    for (const m of Object.keys(all).sort()) if (m !== set.me) try { const p = await open(m, all[m]); if (Date.now() - p.t < 86400000) l.push(p); } catch (e) { /* 鍵が違う・壊れている */ }
    people = l; getErr = '';
  } catch (e) { getErr = why(e); }
  asking = false;
  if (!set.on) wipe(); else if (mine) push();
  paint();
}

// ---- 地図 ----
const X = o => (o + 180) / 360, Y = a => { const s = Math.sin(a * Math.PI / 180); return .5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
let cx = X(137.5), cy = Y(36.5), zoom = 5;
const box = $('map'), tiles = new Map(), fingers = new Map(), world = () => 256 * 2 ** zoom;
function clamp() { zoom = Math.min(18, Math.max(5, zoom)); cx = Math.min(X(154.5), Math.max(X(122), cx)); cy = Math.min(Y(20), Math.max(Y(46), cy)); draw(); }
function go(a, o, z) { cx = X(o); cy = Y(a); zoom = z; clamp(); }
function zoomAt(d, px, py) { const a = world(), ox = px - box.clientWidth / 2, oy = py - box.clientHeight / 2; zoom = Math.min(18, Math.max(5, zoom + d)); const b = world(); cx += ox / a - ox / b; cy += oy / a - oy / b; clamp(); }
function draw() {
  const w = box.clientWidth, h = box.clientHeight, z = Math.round(zoom), n = 2 ** z, size = world() / n, left = cx * world() - w / 2, top = cy * world() - h / 2, keep = new Set();
  for (let x = Math.floor(left / size); x * size < left + w; x++) for (let y = Math.floor(top / size); y * size < top + h; y++) {
    if (x < 0 || y < 0 || x >= n || y >= n) continue;
    const k = z + '/' + x + '/' + y; keep.add(k);
    let g = tiles.get(k);
    if (!g) { g = new Image(); g.alt = ''; g.draggable = false; g.src = 'https://cyberjapandata.gsi.go.jp/xyz/pale/' + k + '.png'; tiles.set(k, g); $('tiles').append(g); }
    g.style.left = x * size - left + 'px'; g.style.top = y * size - top + 'px'; g.style.width = g.style.height = size + .5 + 'px';
  }
  for (const [k, g] of tiles) if (!keep.has(k)) { g.remove(); tiles.delete(k); }
  const q = people.map(p => ({...p, c: Date.now() - p.t > 900000 ? 'pin old' : 'pin'}));
  if (mine) q.push({a: mine.a, o: mine.o, n: '自分', c: 'pin me'});
  $('pins').replaceChildren(...q.map(p => { const e = document.createElement('div'), i = document.createElement('i'), s = document.createElement('span'); e.className = p.c; s.textContent = p.n; e.append(i, s); e.style.left = X(p.o) * world() - left + 'px'; e.style.top = Y(p.a) * world() - top + 'px'; return e; }));
}
function fit() {
  const q = mine ? [...people, mine] : people;
  if (!q.length || !box.clientWidth) return false;
  const x = q.map(p => X(p.o)), y = q.map(p => Y(p.a)), a = Math.min(...x), b = Math.max(...x), c = Math.min(...y), d = Math.max(...y);
  cx = (a + b) / 2; cy = (c + d) / 2;
  zoom = Math.min(15, Math.log2(Math.min(box.clientWidth * .75 / Math.max(b - a, 1e-7), box.clientHeight * .7 / Math.max(d - c, 1e-7)) / 256));
  clamp(); return true;
}
box.addEventListener('pointerdown', e => { box.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); });
box.addEventListener('pointermove', e => {
  const o = fingers.get(e.pointerId); if (!o) return;
  const other = [...fingers].find(([k]) => k !== e.pointerId), c = [e.clientX, e.clientY], r = box.getBoundingClientRect();
  if (other) { const f = other[1], was = Math.hypot(o[0] - f[0], o[1] - f[1]), is = Math.hypot(c[0] - f[0], c[1] - f[1]); if (was > 10 && is > 10) zoomAt(Math.log2(is / was), (c[0] + f[0]) / 2 - r.left, (c[1] + f[1]) / 2 - r.top); }
  const k = other ? 2 : 1; cx -= (c[0] - o[0]) / k / world(); cy -= (c[1] - o[1]) / k / world();
  fingers.set(e.pointerId, c); clamp();
});
for (const n of ['pointerup', 'pointercancel']) box.addEventListener(n, e => fingers.delete(e.pointerId));
box.addEventListener('wheel', e => { e.preventDefault(); const r = box.getBoundingClientRect(); zoomAt(-e.deltaY / 300, e.clientX - r.left, e.clientY - r.top); }, {passive: false});
addEventListener('resize', draw);

// ---- 表示 ----
function paint() {
  if (!set) return;
  const b = $('toggle'), t = Date.now();
  b.textContent = set.on ? '共有オン（押すとオフ）' : '共有オフ（押すとオン）'; b.setAttribute('aria-pressed', set.on);
  $('state').textContent = (set.on ? (sendErr || (sent ? '最後に送ったのは ' + ago(t - sent) : '位置を調べています…')) + '。このページを開いている間だけ送ります' : sendErr || (set.clear ? '送っていません。前の位置は、つながりしだい消します' : 'あなたの位置は送っていません')) + (getErr ? '／相手の位置を受け取れませんでした：' + getErr : '');
  const l = people.map(p => { const e = document.createElement('button'), d = mine ? dist(mine, p) : 0; e.textContent = '● ' + p.n + '　' + ago(t - p.t) + (mine ? '　直線 ' + (d < 1000 ? Math.round(d / 10) * 10 + 'm' : Math.round(d / 1000) + 'km') : ''); if (t - p.t > 900000) e.className = 'old'; e.onclick = () => go(p.a, p.o, 15); return e; });
  if (!l.length) { const e = document.createElement('p'); e.className = 'note'; e.textContent = 'まだ相手の位置はありません（相手が共有をオンにすると出ます）'; l.push(e); }
  const s = $('names').scrollTop; $('names').replaceChildren(...l); $('names').scrollTop = s;
  if (!fitted && people.length) fitted = fit(); else draw();
}
function enter() { show('main'); paint(); poll(); if (set.on) begin(); }

$('toggle').onclick = () => set.on ? end() : begin();
$('all').onclick = () => fit();
$('here').onclick = () => { if (mine) { go(mine.a, mine.o, 15); return; } navigator.geolocation.getCurrentPosition(p => { mine = {a: p.coords.latitude, o: p.coords.longitude}; at = Date.now(); go(mine.a, mine.o, 15); paint(); }, () => { sendErr = '現在地が取れませんでした'; paint(); }, {enableHighAccuracy: true, timeout: 15000}); };
$('in').onclick = () => zoomAt(1, box.clientWidth / 2, box.clientHeight / 2);
$('out').onclick = () => zoomAt(-1, box.clientWidth / 2, box.clientHeight / 2);
$('leave').onclick = async () => { if (!confirm('共有をオフにして、この共有から抜けますか？')) return; end(); await queue; if (set.clear && !confirm('電波がなく、置いてある位置をまだ消せていません。それでも抜けますか？')) return; LS.removeItem(slot); set = null; history.replaceState(null, '', location.pathname); show('none'); };
$('enter').onclick = () => { set = {me: random(12), name: clean($('name').value), on: false, clear: false}; save(); enter(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); poll(); } });
setInterval(poll, 10000);

if (set) enter();
else {
  show('join');
  if (/Android/.test(navigator.userAgent)) {
    $('droid').hidden = false; $('app').href = 'tabilog://join#' + part.join('~');
    fetch('version.json', {cache: 'no-store'}).then(r => r.json()).then(j => { if (/^TabiLog_[0-9.]+\.apk$/.test(j.apk)) $('apk').href = j.apk; }).catch(() => {});
  }
}
})();
