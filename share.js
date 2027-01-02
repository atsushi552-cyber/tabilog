'use strict';
// 位置の共有（iPhone など、アプリを入れないスマホ用）。アプリの Share.java と同じ決まり。
// 位置はこのページの中で暗号化してから送る。部屋の番号と鍵は合言葉から作り、合言葉はどこにも送らない
(() => {
const $ = i => document.getElementById(i), LS = localStorage;
const HOST = /^([a-z0-9-]+(\.[a-z0-9-]+)?\.firebasedatabase\.app|[a-z0-9-]+\.firebaseio\.com)$/;
const show = i => ['join', 'main'].forEach(x => { $(x).hidden = x !== i; });
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const to64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const clean = s => { s = String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim(); return s ? s.slice(0, 12) : 'スマホ'; };
const ago = ms => { const m = Math.floor(Math.max(0, ms) / 60000); return m < 1 ? 'たった今' : m < 60 ? m + ' 分前' : Math.floor(m / 60) + ' 時間前'; };
const ABC = 'abcdefghijkmnpqrstuvwxyz23456789', slot = 'share';
const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => ABC[b & 31]).join('');
// 打った合言葉を整える。違っていれば null（最後の 1 文字は、打ち間違いを見つけるためのもの）
function word(s) {
  s = s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
  const v = [...s].map(c => ABC.indexOf(c));
  return v.length === 12 && !v.includes(-1) && (v.slice(0, 11).reduce((n, x, i) => n + (2 * i + 1) * x, 0) & 31) === v[11] ? s : null;
}
async function derive(w) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(w), 'PBKDF2', false, ['deriveBits']);
  const b = new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('tabilog-share-1'), iterations: 200000}, k, 512));
  return {id: Array.from(b.slice(0, 32), x => ABC[x & 31]).join(''), key: to64(b.slice(32))};
}
let set = JSON.parse(LS.getItem(slot) || 'null'), id, base, key;
function room() {
  const host = set.host; id = set.id; base = 'https://' + host + '/s/' + id;
  key = crypto.subtle.importKey('raw', un64(set.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const aad = m => new TextEncoder().encode(id + '/' + m);
let people = [], members = [], mine = null, at = null, watch = null, sent = 0, tried = 0, last = null, sendErr = '', getErr = '', fitted = false, queue = Promise.resolve(), lock = null;
const save = () => LS.setItem(slot, JSON.stringify(set));

const text = o => new TextEncoder().encode(JSON.stringify(o));
async function wrap(k, slot, o) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), e = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: aad(slot)}, k, text(o)));
  const b = new Uint8Array(12 + e.length); b.set(iv); b.set(e, 12);
  return to64(b);
}
async function unwrap(k, slot, s) {
  const b = un64(s);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: b.slice(0, 12), additionalData: aad(slot)}, k, b.slice(12))));
}
// 自分の鍵の組。秘密のほうはこのスマホから出さない
const EC = {name: 'ECDH', namedCurve: 'P-256'};
async function pairKeys() {
  const k = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  return {priv: to64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', k.privateKey))), pub: to64(new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)))};
}
// 自分と相手の 2 人だけが作れる鍵
async function pair(pub) {
  const mineKey = await crypto.subtle.importKey('pkcs8', un64(set.priv), EC, false, ['deriveBits']), other = await crypto.subtle.importKey('raw', un64(pub), EC, false, []);
  const x = new Uint8Array(await crypto.subtle.deriveBits({name: 'ECDH', public: other}, mineKey, 256)), b = new Uint8Array(64);
  b.set(un64(set.key)); b.set(x, 32);
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', b), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function call(method, url, body) {
  const r = await fetch(url, {method, body, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined});
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? '中継に断られました' : '中継の返事 ' + r.status);
  return r.json();
}
const why = e => e.name === 'TypeError' || e.name === 'TimeoutError' ? '電波がありません' : e.message;
const dist = (a, b) => Math.hypot((a.a - b.a) * 111320, (a.o - b.o) * 111320 * Math.cos(a.a * Math.PI / 180));

// ---- オン・オフ ----
const older = m => members.some(x => x !== m && x.n === m.n && x.seen > m.seen);   // 同じ名前で、もっと新しい登録がある
function checks(box, button, l, first) {
  const c = l.map(m => { const e = document.createElement('label'), i = document.createElement('input'); i.type = 'checkbox'; i.checked = first(m); e.append(i, m.n + (m.seen ? '（' + ago(Math.max(0, Date.now() - m.seen)) + '）' : '') + (older(m) ? '　前の登録かも' : '')); return [e, i, m]; });
  const able = () => { $(button).disabled = !c.some(x => x[1].checked); };
  c.forEach(x => { x[1].onchange = able; });
  $(box).replaceChildren(...c.map(x => x[0])); able();
  return c;
}
// 入れ直す前の登録などを、一覧から消す
function clean1(l) {
  const c = checks('olds', 'wipe', l, older);
  $('wipe').onclick = () => { const q = c.filter(x => x[1].checked).map(x => x[2]); $('old').close(); if (q.length) forget(q); };
  $('old').showModal();
}
// まだ使っている人を消しても、その人のスマホが置き直すので戻る
function forget(q) {
  const u = [], was = set.to.length, at = s => base + '/' + s + '.json';
  for (const g of q) { u.push(at(g.id)); for (const m of members) if (m.id !== g.id) u.push(at(g.id + m.id), at(m.id + g.id)); }
  const gone = i => q.some(x => x.id === i);
  set.to = set.to.filter(x => !gone(x.id)); set.clear = [...new Set([...set.clear, ...u])]; members = members.filter(x => !gone(x.id)); people = people.filter(x => !gone(x.m)); save();
  if (was && !set.to.length && set.on) end(); else { tidy(); paint(); }
}
// 入った直後に、同じ名前の登録があれば、入れ直す前の自分かを聞く
function same() {
  if (!set.fresh) return;
  set.fresh = false; save();
  const q = members.filter(m => m.id !== set.me && m.n === set.name);
  if (q.length && confirm('「' + set.name + '」という名前が、もう登録されています。入れ直す前のあなたですか？\n\n［OK］前の分を消す　［キャンセル］別の人')) forget(q);
}
// 見せる相手を選ぶ。1 人も選ばなければ始まらない
function choose() {
  const l = members.filter(m => m.id !== set.me).sort((a, b) => b.seen - a.seen), was = new Map(set.to.map(x => [x.id, x.pub]));
  $('alone').textContent = l.length ? '' : '見せる相手がまだいないので、共有は始まりません。相手のスマホで同じ合言葉を入れてもらうと、ここで選べるようになります。';
  const c = checks('who', 'go', l, m => was.get(m.id) === m.pub);
  $('tidy').hidden = !l.length; $('tidy').onclick = () => { $('pick').close(); clean1(l); };
  $('go').hidden = !l.length; $('go').textContent = set.on ? 'この人に見せる' : 'この人に見せて始める'; $('no').textContent = l.length ? 'やめる' : '閉じる';
  $('go').onclick = () => {
    const q = c.filter(x => x[1].checked).map(x => ({id: x[2].id, n: x[2].n, pub: x[2].pub}));
    if (!q.length) return;
    $('pick').close();
    set.clear = [...new Set([...set.clear, ...set.to.filter(x => !q.some(y => y.id === x.id)).map(x => base + '/' + set.me + x.id + '.json')])];
    set.to = q; last = null; tried = 0; begin(); tidy(); push();
  };
  $('pick').showModal();
}
function begin() {
  if (!set.to.length) return;
  if (!navigator.geolocation) { sendErr = 'このブラウザーでは位置が取れません'; paint(); return; }
  set.on = true; save();
  if (watch === null) watch = navigator.geolocation.watchPosition(p => { mine = {a: p.coords.latitude, o: p.coords.longitude}; at = Date.now(); if (sendErr.startsWith('位置')) sendErr = ''; push(); paint(); },
    e => { if (e.code === 1) { end(); sendErr = '位置情報の許可がありません。iPhone は［設定］→［プライバシーとセキュリティ］→［位置情報サービス］→［Safari］で許可してください'; } else sendErr = '位置が取れません'; paint(); }, {enableHighAccuracy: true, maximumAge: 10000, timeout: 30000});
  awake(); paint();
}
function end() {
  set.on = false; set.clear = [...new Set([...set.clear, ...set.to.map(x => base + '/' + set.me + x.id + '.json')])]; save();
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = null; last = null; sent = 0; tried = 0; sendErr = '';
  if (lock) { lock.release().catch(() => {}); lock = null; }
  tidy(); paint();
}
// 名前を置く・残っているものを消す。送るのとは 1 つずつ順番に（消したあとに、前の位置が届かないように）
function tidy() {
  if (!set.say && !set.clear.length) return queue;
  return queue = queue.then(async () => {
    if (!set) return;
    for (const u of [...set.clear]) try {
      if (!(set.on && set.to.some(x => u === base + '/' + set.me + x.id + '.json'))) await call('DELETE', u);
      set.clear = set.clear.filter(x => x !== u); save();
    } catch (e) { /* 次にやり直す */ }
    if (set.say) try { await call('PUT', base + '/' + set.me + '.json', JSON.stringify(await wrap(await key, set.me, {n: set.name, k: set.pub, t: Date.now()}))); set.say = false; save(); } catch (e) { /* 次にやり直す */ }
    paint();
  });
}
function push() {
  const t = Date.now(), moved = last && mine ? dist(last, mine) : 1e9;
  if (!set.on || !mine || t - tried < 20000 || (moved < 50 && t - sent < 300000)) return;
  tried = t; const p = mine, when = sendErr.startsWith('位置') ? at : t;
  queue = queue.then(async () => {
    try { for (const x of [...set.to]) if (set.on) await call('PUT', base + '/' + set.me + x.id + '.json', JSON.stringify(await wrap(await pair(x.pub), set.me + x.id, {n: set.name, a: +p.a.toFixed(6), o: +p.o.toFixed(6), t: when}))); if (!set.on) return; last = p; sent = t; sendErr = ''; } catch (e) { sendErr = '送れませんでした：' + why(e); }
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
    const all = await call('GET', base + '.json') || {}, l = [], q = [];
    for (const m of Object.keys(all).filter(x => x.length === 8).sort()) try {
      const c = await unwrap(await key, m, all[m]), n = clean(c.n); q.push({id: m, n, pub: String(c.k), seen: +c.t || 0});
      if (m === set.me || !all[m + set.me]) continue;
      const o = await unwrap(await pair(c.k), m + set.me, all[m + set.me]);
      if (Math.abs(o.a) <= 90 && Math.abs(o.o) <= 180 && Date.now() - o.t < 86400000) { l.push({m, n, a: o.a, o: o.o, t: o.t}); const x = q[q.length - 1]; x.seen = Math.max(x.seen, o.t); }
    } catch (e) { /* 鍵が違う・壊れている */ }
    if (!q.some(x => x.id === set.me && Date.now() - x.seen < 600000)) { set.say = true; save(); }   // 中継から消えていた・古くなったら置き直す
    people = l; members = q; getErr = ''; setTimeout(() => { if (set) same(); }, 0);
  } catch (e) { getErr = why(e); }
  asking = false;
  if (!set) return;
  tidy(); if (set.on && mine) push();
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
let full = false;
// その人と共有できているか（アプリの Share.tie と同じ）
function tie(give, got, old) {
  if (got && old) return [give ? '→' : '△', (give ? '見せています／' : '') + '相手の位置が 15 分以上届いていません'];
  if (got) return give ? ['⇄', 'お互いに見えています'] : ['←', '相手が見えます（自分は見せていません）'];
  return give ? ['→', '見せています（相手の位置は見えません）'] : ['×', '共有していません'];
}
function row(tag, mark, name, more, k) {
  const e = document.createElement(tag);
  e.textContent = full ? k[0] + ' ' + name + more : mark + ' ' + name + more;
  if (!full) { const s = document.createElement('small'); s.textContent = k[0] + ' ' + k[1]; e.append(s); }
  return e;
}
function widen(on) { full = on; document.body.classList.toggle('full', on); $('wide').textContent = on ? '戻す' : '全画面'; $('wide').setAttribute('aria-pressed', on); paint(); }
function paint() {
  if (!set) return;
  const b = $('toggle'), t = Date.now();
  b.textContent = set.on ? '共有オン（押すとオフ）' : '共有オフ（押すとオン）'; b.setAttribute('aria-pressed', set.on);
  $('whom').hidden = !set.on; $('whom').textContent = '見せている相手：' + ([...new Set(set.to.filter(x => !members.length || members.some(m => m.id === x.id)).map(x => x.n))].join('、') || 'いません') + '（変える）';
  $('state').textContent = (set.on ? (sendErr || (sent ? '最後に送ったのは ' + ago(t - sent) : '位置を調べています…')) + '。このページを開いている間だけ送ります' : sendErr || (set.clear.length ? '送っていません。前の位置は、つながりしだい消します' : 'あなたの位置は送っていません')) + (getErr ? '／相手の位置を受け取れませんでした：' + getErr : '');
  const give = i => set.on && sent > 0 && !sendErr && set.to.some(x => x.id === i);
  const l = people.map(p => { const d = mine ? dist(mine, p) : 0, e = row('button', '●', p.n, '　' + ago(t - p.t) + (mine ? '　' + (full ? '' : '直線 ') + (d < 1000 ? Math.round(d / 10) * 10 + 'm' : Math.round(d / 1000) + 'km') : ''), tie(give(p.m), true, t - p.t > 900000)); if (t - p.t > 900000) e.className = 'old'; e.onclick = () => go(p.a, p.o, 15); return e; });
  for (const m of members) if (m.id !== set.me && !people.some(p => p.m === m.id)) l.push(row('p', '○', m.n, older(m) ? '　前の登録かも' : '', tie(give(m.id), false, false)));
  if (!l.length) { const e = document.createElement('p'); e.className = 'note'; e.textContent = 'まだ相手がいません（相手が同じ合言葉を入れると、ここに名前が出ます）'; l.push(e); }
  if (full) { const e = document.createElement('p'); e.className = set.on && !sendErr ? 'is' : 'is off'; e.textContent = !set.on ? '共有オフ（自分は見せていません）' : sendErr ? '共有オン：送れていません' : sent ? '共有オン' : '共有オン：位置を調べています'; l.unshift(e); }
  const s = $('names').scrollTop; $('names').replaceChildren(...l); $('names').scrollTop = s;
  if (!fitted && people.length) fitted = fit(); else draw();
}
function enter() { show('main'); paint(); tidy().then(poll); if (set.on) begin(); }

$('toggle').onclick = () => set.on ? end() : choose();
$('whom').onclick = choose;
$('no').onclick = () => $('pick').close();
$('keep').onclick = () => $('old').close();
$('all').onclick = () => fit();
$('here').onclick = () => { if (mine) { go(mine.a, mine.o, 15); return; } navigator.geolocation.getCurrentPosition(p => { mine = {a: p.coords.latitude, o: p.coords.longitude}; at = Date.now(); go(mine.a, mine.o, 15); paint(); }, () => { sendErr = '現在地が取れませんでした'; paint(); }, {enableHighAccuracy: true, timeout: 15000}); };
$('in').onclick = () => zoomAt(1, box.clientWidth / 2, box.clientHeight / 2);
$('out').onclick = () => zoomAt(-1, box.clientWidth / 2, box.clientHeight / 2);
$('wide').onclick = () => widen(!full);
$('leave').onclick = async () => { if (!confirm('共有をオフにして、この共有から抜けますか？')) return; end(); set.say = false; set.clear = [...set.clear, base + '/' + set.me + '.json']; save(); await tidy(); if (set.clear.length && !confirm('電波がなく、置いてある名前や位置をまだ消せていません。それでも抜けますか？')) return; LS.removeItem(slot); set = null; people = []; members = []; mine = null; fitted = false; first(); };
let entering = false;
$('enter').onclick = async () => {
  const w = word($('word').value), bad = t => { $('bad').textContent = t; };
  if (!w) { bad('合言葉が違います。12 文字をもう一度確かめてください。'); return; }
  if (entering) return;
  entering = true; bad('準備しています…');
  try {
    const r = await fetch('share.json', {cache: 'no-store'}), h = r.ok ? (await r.json()).host : '';
    if (!HOST.test(h)) bad('中継の準備がまだできていません。');
    else { set = {...await derive(w), host: h, ...await pairKeys(), me: random(8), name: clean($('name').value), on: false, say: true, fresh: true, to: [], clear: []}; save(); $('word').value = ''; bad(''); room(); enter(); }
  } catch (e) { bad('準備できませんでした。電波の届く所でやり直してください。'); }
  entering = false;
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); poll(); } });
setInterval(poll, 10000);

if (set) { room(); enter(); }
else first();
function first() {
  show('join');
  if (!/Android/.test(navigator.userAgent)) return;
  $('droid').hidden = false;
  fetch('version.json', {cache: 'no-store'}).then(r => r.json()).then(j => { if (/^TabiLog_[0-9.]+\.apk$/.test(j.apk)) $('apk').href = j.apk; }).catch(() => {});
}
})();
