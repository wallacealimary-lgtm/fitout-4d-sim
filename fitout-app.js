// fitout-app.js — the 4D fit-out viewer. The programme is planned once (engine/fitout.js);
// this file only draws the building and the crews at the chosen moment.
//
// Axes: building x → three X, building y (north) → three -Z, height → three Y.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { planFitout, crewAt, roomStage, isPartition, DEFAULTS } from './engine/fitout.js';
import { cellAt } from './engine/grid.js';

const SRC = new URLSearchParams(location.search).get('b') || './buildings/RCH.building.json';
const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// paint and vinyl colours by department
const PAINT = { 'Ward A': '#cfe3f1', 'Ward B': '#d8ecd7', 'Critical Care': '#e4dcf1', 'Theatres': '#cfe9e6', 'Outpatients': '#f3e6c9',
  'UTC': '#f3d6cf', 'Imaging': '#dad9ee', 'Circulation': '#efece4', 'Public': '#f1e3d3', 'Staff': '#e6ebe0', 'Therapies': '#e0eed9',
  'Education': '#e8e2f0', 'Facilities': '#e5e5e1', 'Plant': '#dcdcd8', 'Core': '#e3e1da' };
const VINYL = { 'Ward A': '#7fa6c4', 'Ward B': '#86ad8a', 'Critical Care': '#9a8bbd', 'Theatres': '#6fa9a3', 'Outpatients': '#c9a66b',
  'UTC': '#c98a7a', 'Imaging': '#8d8bb8', 'Circulation': '#a9a297', 'Public': '#b89a7c', 'Staff': '#9aa58c', 'Therapies': '#8fb07f' };
const SCREED = '#c9c4bb', CONCRETE = '#b9b5ad', STUD = '#a3acb6', BOARD = '#f1efe8', JOINT = '#ddd0b8';

const b = await (await fetch(SRC)).json();
let P = planFitout(b);
// baselines (default crews) for each way of opening zones, kept for comparison
const RELEASE_ASAP = Object.fromEntries(Object.keys(DEFAULTS.release).map(k => [k, 0]));
let mode = 'programme';                            // zones open on programme dates, or 'asap' as crews allow
const bases = { programme: P };
const base = () => bases[mode] ||= planFitout(b, { release: mode === 'asap' ? RELEASE_ASAP : undefined });
const crewsNow = Object.fromEntries(P.trades.map(T => [T.key, T.crews]));
window.fitout = P;
const B = b.rooms, f0 = P.grid.frame;
const cxB = f0.minX + f0.W * f0.cell / 2, cyB = f0.minY + f0.H * f0.cell / 2;
const opts = { colourBy: 'stage', layout: 'side', explode: 2.2, wallH: 1.4, upTo: 2, speed: 510, playing: false };
const wy = b.walls.flatMap(w => [w.y1, w.y2]), bldD = Math.max(...wy) - Math.min(...wy);
const sideGap = bldD + 14;
// 'side': the levels laid out like a drawing sheet, Level 00 nearest the viewer; otherwise stacked
const offZ = li => opts.layout === 'side' ? ((b.levels.length - 1) / 2 - li) * sideGap : 0;
const X = (x) => x - cxB, Z = (y, li = 0) => -(y - cyB) + offZ(li);
const levelY = li => opts.layout === 'side' ? 0 : b.levels[li].elevation * opts.explode;
let t = P.cal.nextWork(0) + 60;

// ------------------------------------------------------------- three.js scene
const view = $('view');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 3000);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49;
scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(60, 110, 40); scene.add(sun);
function fitCamera() {
  const span = Math.max(f0.W, f0.H) * f0.cell;
  if (opts.layout === 'side') { camera.position.set(0, sideGap * 2.6, sideGap * 2.05); controls.target.set(0, 0, 6); }
  else { camera.position.set(span * 0.32, span * 0.72, span * 0.62); controls.target.set(0, 6, 0); }
  controls.update();
}
fitCamera();

let levelGroups = [], floorMeshes = [], roomVerts = new Map(), wallMesh = null, pieces = [];
const PERSON_MAX = 200;
const bodies = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.26, 0.3, 1.45, 10).translate(0, 0.72, 0), new THREE.MeshLambertMaterial(), PERSON_MAX);
const hats = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 12, 8).translate(0, 1.62, 0), new THREE.MeshLambertMaterial(), PERSON_MAX);
for (const m of [bodies, hats]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; scene.add(m); }

function build() {
  for (const g of levelGroups) { scene.remove(g); g.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
  levelGroups = []; floorMeshes = []; roomVerts = new Map(); pieces = [];
  renderer.setClearColor(new THREE.Color(css('--sky')));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(f0.W * f0.cell + 60, f0.H * f0.cell + 60 + (opts.layout === 'side' ? 2 * sideGap : 0)).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: css('--ground') }));
  ground.position.y = -0.06;
  const gg = new THREE.Group(); gg.add(ground); scene.add(gg); levelGroups.push(gg);

  P.grid.levels.forEach((g, li) => {
    const grp = new THREE.Group(); grp.userData.li = li;
    grp.add(slabMesh(g, li));
    const fm = floorMesh(g, li); grp.add(fm); floorMeshes.push(fm);
    grp.add(label(b.levels[li].name.replace(/^RCH /, ''), X(Math.min(...b.walls.map(w => w.x1))) - 2, levelY(li) + 3, Z(Math.max(...wy) + 3, li)));
    scene.add(grp); levelGroups.push(grp);
  });
  // all walls in one instanced mesh, split around doors
  const doorsBy = {};
  for (const d of b.doors) (doorsBy[d.level] ||= []).push(d);
  b.walls.forEach((w, wi) => {
    const li = P.levelOf[w.level], dx = w.x2 - w.x1, dy = w.y2 - w.y1, L = Math.hypot(dx, dy);
    if (L < 0.05) return;
    const ux = dx / L, uy = dy / L, cuts = [];
    for (const d of doorsBy[w.level] || []) {
      if ((d.axis === 'x') !== (Math.abs(ux) > 0.7)) continue;
      const s = (d.x - w.x1) * ux + (d.y - w.y1) * uy, off = Math.abs(-(d.x - w.x1) * uy + (d.y - w.y1) * ux);
      if (off <= w.t / 2 + 0.25 && s > -d.width / 2 && s < L + d.width / 2) cuts.push([s - d.width / 2, s + d.width / 2]);
    }
    cuts.sort((a, c) => a[0] - c[0]);
    let s = 0;
    for (const [a, c] of cuts) { if (a > s) pieces.push({ wi, li, w, ux, uy, a: s, b: a }); s = Math.max(s, c); }
    if (s < L) pieces.push({ wi, li, w, ux, uy, a: s, b: L });
  });
  wallMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshLambertMaterial(), pieces.length);
  wallMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const wg = new THREE.Group(); wg.add(wallMesh); scene.add(wg); levelGroups.push(wg);
  lastState.clear();
}

// a text label that always faces the camera
function label(text, x, y, z) {
  const cv = document.createElement('canvas'), g = cv.getContext('2d'), fs = 48;
  g.font = `600 ${fs}px system-ui, sans-serif`;
  cv.width = Math.ceil(g.measureText(text).width) + 40; cv.height = fs + 30;
  g.font = `600 ${fs}px system-ui, sans-serif`; g.fillStyle = css('--ink'); g.textBaseline = 'middle'; g.fillText(text, 20, cv.height / 2);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = 3.2; sp.scale.set(h * cv.width / cv.height, h, 1); sp.position.set(x, y, z); sp.renderOrder = 10;
  return sp;
}

// the structural slab under each level (so upper floors read as floors before the screed colours arrive)
function slabMesh(g, li) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < g.room.length; i++) if (g.room[i] >= 0 || (!g.outside[i] && !g.blocked[i])) {
    const cx = i % g.W, cy = (i / g.W) | 0; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
  }
  const w = (x1 - x0 + 1) * g.cell, d = (y1 - y0 + 1) * g.cell;
  const m = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.3, d + 0.6), new THREE.MeshLambertMaterial({ color: CONCRETE }));
  m.position.set(X(g.minX + (x0 + x1 + 1) / 2 * g.cell), levelY(li) - 0.16, Z(g.minY + (y0 + y1 + 1) / 2 * g.cell, li));
  return m;
}

// floor: cells merged into rectangles per room; remember each room's vertex range for recolouring
function floorMesh(g, li) {
  const pos = [], col = [], y = levelY(li) + 0.02, open0 = new Map(), rects = [];
  let open = open0;
  for (let cy = 0; cy < g.H; cy++) {
    const runs = [];
    for (let cx = 0; cx < g.W;) {
      const k = g.room[cy * g.W + cx];
      let e = cx; while (e + 1 < g.W && g.room[cy * g.W + e + 1] === k) e++;
      if (k >= 0 && B[k].kind !== 'lift') runs.push([cx, e, k]);
      cx = e + 1;
    }
    const next = new Map();
    for (const [a, e, k] of runs) {
      const id = a + ',' + e + ',' + k, r = open.get(id);
      if (r) { r.y1 = cy; next.set(id, r); open.delete(id); } else { const nr = { x0: a, x1: e, y0: cy, y1: cy, k }; rects.push(nr); next.set(id, nr); }
    }
    open = next;
  }
  const c = new THREE.Color(SCREED);
  for (const r of rects) {
    const start = pos.length / 3;
    const xa = X(g.minX + r.x0 * g.cell), xb = X(g.minX + (r.x1 + 1) * g.cell), za = Z(g.minY + r.y0 * g.cell, li), zb = Z(g.minY + (r.y1 + 1) * g.cell, li);
    pos.push(xa, y, za, xb, y, za, xb, y, zb, xa, y, za, xb, y, zb, xa, y, zb);
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
    (roomVerts.get(r.k) || roomVerts.set(r.k, []).get(r.k)).push([li, start, 6]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.userData.li = li;
  return m;
}

// ------------------------------------------------------------- per-frame state
const lastState = new Map();
const _c = new THREE.Color(), _c2 = new THREE.Color();
// Stage colouring: the trade working in the room in its full colour; a room between trades in a
// pale version of the last trade that finished there; not started in screed grey.
const PALE = '#ffffff', HANDED = '#f4f5f2';               // handed over: near-white, reads as finished
function stageColour(s, c) {
  if (s.active >= 0) return c.set(P.trades[s.active].colour);
  if (s.done >= P.trades.length - 1) return c.set(HANDED);
  if (s.done >= 0) return c.set(P.trades[s.done].colour).lerp(_c2.set(PALE), 0.55);
  return c.set(SCREED);
}
// where each room is now: 'none', or [trade index, working?]
function stageCounts() {
  const n = P.trades.map(() => [0, 0]); let none = 0, handed = 0;
  for (const R of P.rooms) {
    const s = roomStage(P, R, t);
    if (s.active >= 0) n[s.active][0]++;
    else if (s.done >= P.trades.length - 1) handed++;
    else if (s.done >= 0) n[s.done][1]++;
    else none++;
  }
  return { n, none, handed };
}

function paintRooms() {
  const dirty = new Set();
  for (const R of P.rooms) {
    const s = roomStage(P, R, t);
    const key = opts.colourBy + s.done + ':' + s.active;
    if (lastState.get(R.ri) === key) continue;
    lastState.set(R.ri, key);
    if (opts.colourBy === 'stage') stageColour(s, _c);
    else {
      if (s.done >= 6) _c.set(VINYL[R.dept] || '#a9a297');
      else _c.set(SCREED);
      if (s.done >= 8) _c.offsetHSL(0, 0.04, 0.06);                    // cleaned and handed over
      if (s.active >= 0) _c.lerp(_c2.set(P.trades[s.active].colour), 0.45);
    }
    for (const [li, start, n] of roomVerts.get(R.ri) || []) {
      const attr = floorMeshes[li].geometry.attributes.color;
      for (let k = 0; k < n; k++) attr.setXYZ(start + k, _c.r, _c.g, _c.b);
      dirty.add(li);
    }
  }
  for (const li of dirty) floorMeshes[li].geometry.attributes.color.needsUpdate = true;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function paintWalls() {
  pieces.forEach((pc, k) => {
    const W = P.walls[pc.wi], w = pc.w, visible = pc.li <= opts.upTo;
    let h = opts.wallH, thick = w.t, col;
    if (!isPartition(w)) col = CONCRETE;                                     // precast core and facade
    else if (!W.stud || t < W.stud[0]) h = 0;                               // not started
    else if (t < W.stud[1]) { h = opts.wallH * Math.min(1, (t - W.stud[0]) / (W.stud[1] - W.stud[0]) * 1.1); col = STUD; thick = 0.07; }
    else if (t < W.board) { col = STUD; thick = 0.07; }                      // framed, open for M&E
    else if (t < W.tape) col = BOARD;
    else if (t < W.paint) col = JOINT;
    else col = PAINT[W.paintRoom?.[1]] || '#ecebe4';
    if (!visible) h = 0;
    const mx = w.x1 + pc.ux * (pc.a + pc.b) / 2, my = w.y1 + pc.uy * (pc.a + pc.b) / 2;
    _q.setFromAxisAngle(UP, Math.atan2(pc.uy, pc.ux));
    _p.set(X(mx), levelY(pc.li) + 0.02, Z(my, pc.li));
    _s.set(Math.max(0.02, pc.b - pc.a), Math.max(0.001, h), thick);
    wallMesh.setMatrixAt(k, _m.compose(_p, _q, _s));
    wallMesh.setColorAt(k, _c.set(col || CONCRETE));
  });
  wallMesh.instanceMatrix.needsUpdate = true;
  if (wallMesh.instanceColor) wallMesh.instanceColor.needsUpdate = true;
}

let crewPos = [];
function paintCrews() {
  let n = 0;
  crewPos = [];
  const hat = new THREE.Color('#ffffff'), hi = new THREE.Color('#ffd43b');
  for (const c of P.crews) {
    const ms = crewAt(P, c, t);
    if (!ms) continue;
    const T = P.trades[c.trade];
    for (const m of ms) {
      if (m.li > opts.upTo || n >= PERSON_MAX) continue;
      _p.set(X(m.x), levelY(m.li) + 0.03, Z(m.y, m.li));
      bodies.setMatrixAt(n, _m.compose(_p, _q.identity(), _s.set(1, 1, 1)));
      bodies.setColorAt(n, _c.set(T.colour));
      hats.setMatrixAt(n, _m);
      hats.setColorAt(n, m.idle ? hi : hat);
      crewPos.push({ c, m });
      n++;
    }
  }
  bodies.count = hats.count = n;
  for (const im of [bodies, hats]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
}

// ------------------------------------------------------------- HUD, trades panel, flowline
const fmtDate = d => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const tradeRows = P.trades.map(T => {
  const row = document.createElement('div'); row.className = 'trade';
  row.innerHTML = `<i style="background:${T.colour}"></i><span>${T.name}</span><small></small>`
    + `<span class="crew"><button data-k="${T.key}" data-d="-1" aria-label="Fewer ${T.name} gangs">−</button><b></b><button data-k="${T.key}" data-d="1" aria-label="More ${T.name} gangs">+</button></span>`
    + `<div class="bar"><span style="background:${T.colour}"></span></div>`;
  $('trades').append(row);
  return { small: row.querySelector('small'), bar: row.querySelector('.bar span'), n: row.querySelector('.crew b'), key: T.key };
});
const pale = hex => '#' + _c.set(hex).lerp(_c2.set(PALE), 0.55).getHexString();
const stageRows = [];
{
  const add = (sw, label) => { const r = document.createElement('div'); r.className = 'stage'; r.innerHTML = `<span>${sw}</span><span>${label}</span><b></b>`; $('stages').append(r); stageRows.push(r.querySelector('b')); };
  add(`<i style="background:${SCREED}"></i>`, 'Not started');
  for (const T of P.trades.slice(0, -1)) add(`<i style="background:${T.colour}"></i><i style="background:${pale(T.colour)}"></i>`, T.name);
  const L = P.trades[P.trades.length - 1];
  add(`<i style="background:${L.colour}"></i>`, L.name);
  add(`<i style="background:${HANDED};outline:1px solid var(--line)"></i>`, 'Handed over');
}
function stageKey() {
  const { n, none, handed } = stageCounts();
  stageRows[0].textContent = none;
  n.slice(0, -1).forEach(([w, d], i) => { stageRows[i + 1].textContent = (w ? `${w} on` : '') + (w && d ? ' · ' : '') + (d ? `${d} done` : '') || '–'; });
  stageRows[stageRows.length - 2].textContent = n[n.length - 1][0] ? `${n[n.length - 1][0]} on` : '–';
  stageRows[stageRows.length - 1].textContent = handed;
}
$('wallLegend').innerHTML = [['Studs (framing)', STUD], ['Boarded', BOARD], ['Taped & jointed', JOINT], ['Painted', PAINT['Ward A']], ['Precast', CONCRETE]]
  .map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join('');
let byTrade = P.trades.map(T => P.tasks.filter(k => k.trade === T.index));

// ------------------------------------------------------------- what-if: change the gangs, replan
const fmtLong = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
function showFinish() {
  for (const r of tradeRows) r.n.textContent = crewsNow[r.key];
  const days = Math.round((P.end - base().end) / 1440), gangs = Object.values(crewsNow).reduce((a, n) => a + n, 0);
  const baseN = base().trades.reduce((a, T) => a + T.crews, 0);
  const delta = P === base() || days === 0 ? 'same as baseline' : `<b class="${days < 0 ? 'good' : 'bad'}">${Math.abs(days)} days ${days < 0 ? 'earlier' : 'later'}</b> than baseline`;
  $('finish').innerHTML = `Handover <b>${fmtLong(P.cal.date(P.end))}</b> · ${delta}<br><small>${gangs} gangs (baseline ${baseN}) · ${mode === 'asap' ? 'zones open as soon as crews can take them' : 'zones open on programme dates (programme handover 24 Jan 2028)'}</small>`;
  $('resetCrews').hidden = P === base();
}
function replan() {
  const same = base().trades.every(T => crewsNow[T.key] === T.crews);
  const t0 = performance.now();
  P = same ? base() : planFitout(b, { crews: { ...crewsNow }, release: mode === 'asap' ? RELEASE_ASAP : undefined });
  window.fitout = P;
  byTrade = P.trades.map(T => P.tasks.filter(k => k.trade === T.index));
  lastState.clear();
  t = Math.min(t, P.end);
  showFinish(); refresh(true);
  $('replanMs').textContent = same ? '' : `replanned ${P.tasks.length} tasks in ${Math.round(performance.now() - t0)} ms`;
}
$('trades').addEventListener('click', e => {
  const btn = e.target.closest('button[data-k]'); if (!btn) return;
  const k = btn.dataset.k, n = Math.max(1, Math.min(20, crewsNow[k] + +btn.dataset.d));
  if (n === crewsNow[k]) return;
  crewsNow[k] = n; replan();
});
$('resetCrews').addEventListener('click', () => { for (const T of base().trades) crewsNow[T.key] = T.crews; replan(); });
seg('release', v => { mode = v ? 'asap' : 'programme'; replan(); });

function hud() {
  const d = P.cal.date(t), onSite = P.cal.isWork(t);
  $('hDate').textContent = fmtDate(d);
  const week = Math.floor(t / 10080) + 1;
  $('hTime').textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} · week ${week} of fit-out`;
  let working = 0, walking = 0;
  for (const { m } of crewPos) { if (m.walking) walking++; else if (!m.idle) working++; }
  $('hCrew').textContent = onSite ? `${crewPos.length} operatives on site · ${walking} moving` : 'Off site (outside working hours)';
  const handed = P.rooms.filter(R => R.tasks[8] && R.tasks[8].end <= t).length;
  $('hDone').textContent = `${handed} of ${P.rooms.length} rooms handed over`;
  byTrade.forEach((ks, i) => {
    const done = ks.filter(k => k.end <= t).length, active = ks.filter(k => k.start <= t && k.end > t).length;
    tradeRows[i].small.textContent = `${Math.round(100 * done / ks.length)}%${active ? ` · ${active} rooms on` : ''}`;
    tradeRows[i].bar.style.width = `${100 * done / ks.length}%`;
  });
  $('scrub').value = Math.round(1000 * t / P.end);
  $('scrubOut').textContent = fmtShort(d);
}

const lob = $('lob');
function drawLob() {
  const dpr = devicePixelRatio || 1, W = lob.clientWidth, H = lob.clientHeight;
  lob.width = W * dpr; lob.height = H * dpr;
  const g = lob.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
  const L = 46, R = 6, T0 = 6, Bm = 20, nz = P.zones.length;
  const span = Math.max(P.end, base().end), xOf = tt => L + (W - L - R) * tt / span, yOf = z => H - Bm - (H - Bm - T0) * z / nz;
  g.font = '10.5px system-ui'; g.fillStyle = css('--muted'); g.strokeStyle = css('--line');
  P.zones.forEach((Z, k) => { g.fillText(Z.z, 2, yOf(k + 0.5) + 3); g.beginPath(); g.moveTo(L, yOf(k)); g.lineTo(W - R, yOf(k)); g.stroke(); });
  for (let d = 0; d <= span; d += 1440) {
    const dt = P.cal.date(d);
    if (dt.getDate() === 1) { g.fillText(dt.toLocaleDateString('en-GB', { month: 'short' }), xOf(d) - 8, H - 6); g.beginPath(); g.moveTo(xOf(d), T0); g.lineTo(xOf(d), H - Bm); g.stroke(); }
  }
  const bands = (plan, colour, alpha) => {
    g.globalAlpha = alpha;
    plan.trades.forEach(T => {
      g.fillStyle = colour || T.colour;
      plan.zones.forEach((Z, k) => {
        const ks = Z.rooms.map(R => R.tasks[T.index]).filter(Boolean);
        const s = Math.min(...ks.map(x => x.start)), e = Math.max(...ks.map(x => x.end));
        g.beginPath(); g.moveTo(xOf(s), yOf(k)); g.lineTo(xOf(s) + 2.5, yOf(k)); g.lineTo(xOf(e) + 2.5, yOf(k + 1)); g.lineTo(xOf(e), yOf(k + 1)); g.closePath(); g.fill();
      });
    });
  };
  if (P !== base()) bands(base(), css('--muted'), 0.28);       // baseline as a grey ghost
  bands(P, null, 0.75);
  g.globalAlpha = 1; g.strokeStyle = css('--ink'); g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(xOf(t), T0); g.lineTo(xOf(t), H - Bm); g.stroke();
}
lob.addEventListener('click', e => {
  const r = lob.getBoundingClientRect(), L = 46, R = 6;
  t = Math.max(0, Math.min(P.end, (e.clientX - r.left - L) / (r.width - L - R) * Math.max(P.end, base().end)));
  t = P.cal.nextWork(t); refresh(true);
});

// ------------------------------------------------------------- hover tooltips
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), tip = $('tip');
renderer.domElement.addEventListener('pointermove', e => {
  const r = renderer.domElement.getBoundingClientRect();
  mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hc = ray.intersectObject(bodies, false)[0];
  let html = '';
  if (hc && crewPos[hc.instanceId]) {
    const { c, m } = crewPos[hc.instanceId], e2 = c.timeline.findLast(x => x.t0 <= t);
    const where = e2?.k === 'work' ? B[e2.ri].name : 'walking to next room';
    html = `<b>${c.name}</b><br>${m.walking && e2?.k === 'walk' ? 'Walking to ' + B[c.timeline[c.timeline.indexOf(e2) + 1]?.ri]?.name : (m.idle ? 'Waiting for the next room' : 'Working in ' + where)}`;
  } else {
    const hf = ray.intersectObjects(floorMeshes.filter(f => f.parent.visible), false)[0];
    if (hf) {
      const li = hf.object.userData.li, g = P.grid.levels[li], i = cellAt(g, hf.point.x + cxB, -(hf.point.z - offZ(li)) + cyB), ri = i >= 0 ? g.room[i] : -1, R = P.roomByRi.get(ri);
      if (R) {
        const s = roomStage(P, R, t);
        const now = s.active >= 0 ? `${P.trades[s.active].name} (${Math.round(s.frac * 100)}%)` : s.done >= 0 ? `done: ${P.trades[s.done].name}` : 'not started';
        const ho = R.tasks[8] ? fmtShort(P.cal.date(R.tasks[8].end)) : '–';
        html = `<b>${B[ri].name}</b><br>${B[ri].number} · ${R.dept} · ${Math.round(R.floor)} m²<br>Now: ${now}<br>Handover: ${ho}`;
      }
    }
  }
  tip.style.display = html ? 'block' : 'none';
  if (html) { tip.innerHTML = html; tip.style.left = Math.min(e.clientX - r.left + 14, r.width - 270) + 'px'; tip.style.top = (e.clientY - r.top + 14) + 'px'; }
});
renderer.domElement.addEventListener('pointerleave', () => { tip.style.display = 'none'; });

// ------------------------------------------------------------- controls and loop
function seg(id, fn) {
  $(id).addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    for (const x of $(id).children) x.classList.toggle('on', x === btn);
    fn(+btn.dataset.v);
  });
}
seg('speed', v => { opts.speed = v; });
seg('levels', v => { opts.upTo = v; levelGroups.forEach(gr => { if (gr.userData.li !== undefined) gr.visible = gr.userData.li <= v; }); refresh(true); });
seg('explode', v => { if (v === 0) opts.layout = 'side'; else { opts.layout = 'stack'; opts.explode = v; } build(); fitCamera(); refresh(true); });
seg('wallH', v => { opts.wallH = v; refresh(true); });
seg('colourBy', v => { opts.colourBy = v ? 'finish' : 'stage'; $('stageBox').hidden = !!v; refresh(true); });
// Reset everything: default view settings (by pressing each control's default button), default gangs,
// programme dates, back to the first working hour, paused, camera home.
const DEFAULT_SEG = { speed: '510', levels: '2', explode: '0', wallH: '1.4', colourBy: '0', release: '0' };
$('resetAll').addEventListener('click', () => {
  opts.playing = false; $('play').textContent = 'Play';
  for (const [id, v] of Object.entries(DEFAULT_SEG)) {
    const btn = $(id).querySelector(`button[data-v="${v}"]`);
    if (!btn.classList.contains('on')) btn.click();
  }
  for (const T of bases.programme.trades) crewsNow[T.key] = T.crews;
  mode = 'programme'; replan();
  t = P.cal.nextWork(0) + 60;
  fitCamera(); refresh(true);
});
$('play').addEventListener('click', () => {
  opts.playing = !opts.playing;
  if (opts.playing && t >= P.end) t = P.cal.nextWork(0) + 60;
  $('play').textContent = opts.playing ? 'Pause' : 'Play';
});
$('scrub').addEventListener('input', e => { t = P.cal.nextWork(P.end * e.target.value / 1000); refresh(true); });

let lobT = -1;
function refresh(force) {
  paintRooms(); paintWalls(); paintCrews(); hud(); stageKey();
  if (force || Math.abs(t - lobT) > 720) { drawLob(); lobT = t; }
}
function resize() {
  const w = view.clientWidth, h = view.clientHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); drawLob();
}
addEventListener('resize', resize);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { build(); refresh(true); });

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (opts.playing) {
    t += dt * opts.speed;
    if (!P.cal.isWork(t)) t = P.cal.nextWork(t);          // skip nights and weekends
    if (t >= P.end) { t = P.end; opts.playing = false; $('play').textContent = 'Play'; }
    refresh(false);
  }
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
build(); resize(); showFinish(); refresh(true);
requestAnimationFrame(frame);
// for tests: jump to a time
window.fitoutView = { camera, controls };
window.fitoutSeek = tt => { t = tt; refresh(true); renderer.render(scene, camera); return { date: P.cal.date(t).toString(), crews: crewPos.length }; };
