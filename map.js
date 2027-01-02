'use strict';
// アプリ「旅の記録」の中で Google の地図を出すページ。キーと通った道はアプリから渡され、このページには置かない。道は Google にも送らない
let map, plan, traffic, dot, trail, follow = false, cfg;
const say = s => { document.getElementById('say').textContent = s; };
const ll = a => { const r = []; for (let i = 0; i + 1 < a.length; i += 2) r.push({ lat: a[i], lng: a[i + 1] }); return r; };

function start(c) {
  if (cfg) return;
  cfg = c;
  say('地図を読み込んでいます…');
  const s = document.createElement('script');
  s.src = 'https://maps.googleapis.com/maps/api/js?' + new URLSearchParams({ key: c.key, v: 'quarterly', language: 'ja', region: 'JP', loading: 'async', callback: 'ready' });
  delete c.key;
  s.onerror = () => say('地図を読み込めませんでした。電波の良い所で開き直してください');
  document.head.append(s);
}

function gm_authFailure() { say('キーが使えませんでした'); }

function ready() {
  const g = google.maps;
  say('');
  map = new g.Map(document.getElementById('map'), {
    center: { lat: cfg.lat, lng: cfg.lon }, zoom: cfg.zoom, gestureHandling: 'greedy', mapTypeId: cfg.type,
    zoomControl: true, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, rotateControl: false, cameraControl: false
  });
  traffic = new g.TrafficLayer();
  jam(cfg.jam);
  for (const l of cfg.lines) line(ll(l), '#7b1fa2', 4, 3);
  trail = line([], '#7b1fa2', 4, 3);
  if (cfg.plan.length) plan = line(ll(cfg.plan), '#10385f', 3, 2);
  for (const d of cfg.dots) mark({ lat: d[0], lng: d[1] }, d[2] === 1 ? '#5e35b1' : '#1f7a5c', 5);
  if (cfg.goal) new g.Marker({ map, position: { lat: cfg.goal[0], lng: cfg.goal[1] }, title: cfg.name });
  if (cfg.jamAt) new g.Marker({ map, position: { lat: cfg.jamAt[0], lng: cfg.jamAt[1] }, clickable: false, zIndex: 50, label: { text: '渋滞はここから', color: '#b3261e', fontWeight: 'bold', fontSize: '14px' }, icon: { path: g.SymbolPath.CIRCLE, scale: 9, fillColor: '#b3261e', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, labelOrigin: new g.Point(0, -2.4) } });
  map.addListener('dragstart', () => { follow = false; });
}

const line = (path, color, w, z) => new google.maps.Polyline({ map, path, strokeColor: color, strokeWeight: w, strokeOpacity: 0.85, zIndex: z, clickable: false });

const mark = (position, color, scale) => new google.maps.Marker({ map, position, clickable: false, icon: { path: google.maps.SymbolPath.CIRCLE, scale, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 } });

/** 今いる所。run＝記録中（線ものばす）。tlat・tlng＝ms のあとに着く所。あれば、そこまで動かし続ける */
let moving = 0;
function here(lat, lng, head, run, tlat, tlng, ms) {
  if (!map) return;
  const p = { lat, lng }, a = head >= 0;
  if (!dot) dot = new google.maps.Marker({ map, clickable: false, zIndex: 99 });
  cancelAnimationFrame(moving);
  const from = dot.getPosition(), jump = !ms || !from || Math.abs(from.lat() - tlat) + Math.abs(from.lng() - tlng) > 0.005;
  if (jump) dot.setPosition(p);
  dot.setIcon({ path: a ? google.maps.SymbolPath.FORWARD_CLOSED_ARROW : google.maps.SymbolPath.CIRCLE, scale: a ? 6 : 8, rotation: a ? head : 0, fillColor: '#1a73e8', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 });
  if (run) trail.getPath().push(new google.maps.LatLng(p));
  if (jump) { if (follow) map.panTo(p); return; }
  const a0 = from.lat(), b0 = from.lng(), t0 = performance.now();
  let drawn = 0;
  const run1 = t => {
    const k = Math.max(0, Math.min(1, (t - t0) / ms));
    if (t - drawn > 28 || k === 1) { drawn = t; const q = { lat: a0 + (tlat - a0) * k, lng: b0 + (tlng - b0) * k }; dot.setPosition(q); if (follow) map.setCenter(q); }
    if (k < 1) moving = requestAnimationFrame(run1);
  };
  moving = requestAnimationFrame(run1);
}

function go() { if (!map) return; follow = true; if (dot) { map.panTo(dot.getPosition()); if (map.getZoom() < 14) map.setZoom(14); } }
/** ルートを、Google に聞いたものに替える */
function route(a) {
  if (!a.length) return;
  cfg.plan = a;
  if (!map) return;
  if (plan) plan.setPath(ll(a)); else plan = line(ll(a), '#10385f', 3, 2);
}
function kind(t) { if (map) map.setMapTypeId(t); else if (cfg) cfg.type = t; }
function jam(on) { if (traffic) traffic.setMap(on ? map : null); else if (cfg) cfg.jam = on; }
function whole() {
  if (!map) return;
  const b = new google.maps.LatLngBounds();
  for (const p of ll(cfg.plan)) b.extend(p);
  if (b.isEmpty()) for (const l of cfg.lines) for (const p of ll(l)) b.extend(p);
  follow = false;
  if (!b.isEmpty()) map.fitBounds(b, 30);
}
