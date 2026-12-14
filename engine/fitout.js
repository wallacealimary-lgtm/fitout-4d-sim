// fitout.js — a 4D fit-out simulation: trade crews working room by room through a building.
//
// The whole programme is planned up front (a small discrete-event simulation), so the viewer
// can scrub to any moment. Each room goes through the trades in order; a trade can start a room
// once the trade before it has finished there (plus any drying or curing time) and no other
// trade is in the room. Crews of each trade pick the next ready room in zone order, nearest
// first, walk there along the corridors (flow fields on the floor grid, stairs between levels),
// and work for quantity / productivity hours inside working hours.
//
// Times are minutes since midnight on the start date.

import { buildGrids, flowField, cellAt, cellCentre } from './grid.js';

export const TRADES = [
  // key, name, colour, gang size, crews, rate m²/h per gang, quantity basis, gap after (hours)
  { key: 'stud',  name: 'Studwork (walling)',   colour: '#8d99ae', gang: 2, crews: 6, rate: 7,  qty: 'frame', gap: 0 },
  { key: 'mep1',  name: 'M&E first fix',        colour: '#f08c00', gang: 2, crews: 6, rate: 6,  qty: 'floor', gap: 0 },
  { key: 'board', name: 'Boarding',             colour: '#e9c46a', gang: 2, crews: 6, rate: 6,  qty: 'lining', gap: 0 },
  { key: 'tape',  name: 'Taping & jointing',    colour: '#bc8a5f', gang: 1, crews: 5, rate: 9,  qty: 'lining', gap: 24 },
  { key: 'ceil',  name: 'Ceilings',             colour: '#4dabf7', gang: 2, crews: 4, rate: 7,  qty: 'floor', gap: 0 },
  { key: 'paint', name: 'Painting',             colour: '#e64980', gang: 2, crews: 6, rate: 9,  qty: 'lining', gap: 12 },
  { key: 'floor', name: 'Vinyl flooring',       colour: '#2f9e44', gang: 2, crews: 3, rate: 10, qty: 'floor', gap: 24 },
  { key: 'fix2',  name: 'Second fix',           colour: '#7048e8', gang: 2, crews: 5, rate: 8,  qty: 'floor', gap: 0 },
  { key: 'clean', name: 'Clean & handover',     colour: '#12b886', gang: 2, crews: 2, rate: 30, qty: 'floor', gap: 0 },
];

export const DEFAULTS = {
  start: '2027-08-04',              // RCH programme: FIT-L00-W starts Wed 4 Aug 2027
  dayStart: 8 * 60, dayEnd: 16 * 60 + 30,
  walk: 1.2,                        // m/s
  stairMin: 1.5,                    // minutes per storey on the stairs
  studH: 4.2, liningH: 3.0,         // stud to slab, lining to ceiling (m)
  minTaskH: 1.5,
  // zone release, calendar days after the start (from the RCH programme's FIT-* activities)
  release: { 'L00-W': 0, 'L00-C': 14, 'L00-E': 42, 'L01-W': 61, 'L01-C': 64, 'L01-E': 89, 'L02-W': 107, 'L02-C': 114, 'L02-E': 139 },
};

const WORK_KINDS = new Set(['room', 'corridor', 'crosslink', 'lobby', 'entrance', 'concourse']);
export const isPartition = w => /^(PT-|SCR-)/.test(w.type);
const isLiningOnly = w => /^PC-/.test(w.type);     // precast core / facade: dry-lined and painted, not framed

// ------------------------------------------------------------- calendar
export function calendar(startISO, { dayStart, dayEnd }) {
  const d0 = new Date(startISO + 'T00:00:00');
  const dow0 = d0.getDay();                                    // 0 Sun .. 6 Sat
  const isWorkDay = day => { const w = (dow0 + day) % 7; return w >= 1 && w <= 5; };
  const isWork = t => { const day = Math.floor(t / 1440), m = t - day * 1440; return isWorkDay(day) && m >= dayStart && m < dayEnd; };
  function nextWork(t) {
    let day = Math.floor(t / 1440), m = t - day * 1440;
    if (isWorkDay(day) && m < dayStart) return day * 1440 + dayStart;
    if (isWorkDay(day) && m < dayEnd) return t;
    do day++; while (!isWorkDay(day));
    return day * 1440 + dayStart;
  }
  function addWork(t, mins) {
    t = nextWork(t);
    while (mins > 1e-6) {
      const day = Math.floor(t / 1440), left = day * 1440 + dayEnd - t;
      if (mins <= left) return t + mins;
      mins -= left; t = nextWork(day * 1440 + dayEnd);
    }
    return t;
  }
  const date = t => new Date(d0.getTime() + t * 60000);
  return { d0, isWork, nextWork, addWork, date, dayStart, dayEnd };
}

// ------------------------------------------------------------- planning
export function planFitout(building, opts = {}) {
  const o = { ...DEFAULTS, ...opts, release: { ...DEFAULTS.release, ...(opts.release || {}) } };
  const trades = (opts.trades || TRADES).map((t, k) => ({ ...t, ...(opts.crews?.[t.key] ? { crews: opts.crews[t.key] } : {}), index: k }));
  const cal = calendar(o.start, o);
  const grid = buildGrids(building, { furniture: false, cell: 0.5 });
  const levelOf = Object.fromEntries(building.levels.map((l, i) => [l.code, i]));
  const B = building.rooms;

  // room cells
  const roomCells = B.map(() => []);
  grid.levels.forEach(g => { for (let i = 0; i < g.room.length; i++) if (g.room[i] >= 0) roomCells[g.room[i]].push(i); });

  // work rooms and zones
  const zoneOrder = [];
  for (const lv of building.levels) for (const z of ['W', 'C', 'E']) zoneOrder.push(`${lv.code}-${z}`);
  const zoneOf = r => `${r.level}-${(r.compartment || '').split('-')[1]?.[0] || 'C'}`;
  const rooms = [];
  B.forEach((r, ri) => {
    if (!WORK_KINDS.has(r.kind) || !roomCells[ri].length) return;
    const g = grid.levels[levelOf[r.level]], cellA = g.cell * g.cell;
    rooms.push({ ri, id: r.id, name: r.name, dept: r.dept, level: levelOf[r.level], zone: zoneOf(r),
      zi: Math.max(0, zoneOrder.indexOf(zoneOf(r))), floor: roomCells[ri].length * cellA, frame: 0, lining: 0, walls: [] });
  });
  const roomByRi = new Map(rooms.map(R => [R.ri, R]));

  // walls: which rooms each face belongs to
  const walls = building.walls.map((w, wi) => {
    const li = levelOf[w.level], g = grid.levels[li], L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
    const nx = -(w.y2 - w.y1) / (L || 1), ny = (w.x2 - w.x1) / (L || 1), off = w.t / 2 + 0.55;
    const sides = [];
    for (const s of [1, -1]) {
      const hits = new Map();
      for (const f of [0.2, 0.5, 0.8]) {
        const i = cellAt(g, w.x1 + (w.x2 - w.x1) * f + nx * off * s, w.y1 + (w.y2 - w.y1) * f + ny * off * s);
        const ri = i >= 0 ? g.room[i] : -1;
        if (roomByRi.has(ri)) hits.set(ri, (hits.get(ri) || 0) + 1);
      }
      const best = [...hits].sort((a, b) => b[1] - a[1])[0];
      if (best) sides.push(best[0]);
    }
    return { wi, li, L, part: isPartition(w), lining: isLiningOnly(w) || isPartition(w), sides: [...new Set(sides)] };
  });
  for (const W of walls) {
    for (const ri of W.sides) {
      const R = roomByRi.get(ri); R.walls.push(W.wi);
      if (W.lining) R.lining += W.L * o.liningH;                       // each face is lined in its own room
      if (W.part) R.frame += W.L * o.studH / W.sides.length;           // framing shared between the rooms either side
    }
  }
  for (const R of rooms) { R.frame = Math.max(R.frame, 2); R.lining = Math.max(R.lining, 4); }
  // which room frames each partition: the one reached first in zone order
  for (const W of walls) if (W.part && W.sides.length) W.framer = W.sides.slice().sort((a, b) => roomByRi.get(a).zi - roomByRi.get(b).zi || a - b)[0];

  // flow fields to each room (cached) and to the stairs
  const fieldCache = new Map();
  const seedCell = ri => {
    const r = B[ri], g = grid.levels[levelOf[r.level]], i = cellAt(g, r.x, r.y);
    return i >= 0 && !g.blocked[i] && g.room[i] === ri ? i : roomCells[ri][(roomCells[ri].length / 2) | 0];
  };
  const fieldTo = ri => {
    if (!fieldCache.has(ri)) { const g = grid.levels[levelOf[B[ri].level]]; fieldCache.set(ri, flowField(g, new Map([[seedCell(ri), 0]]))); }
    return fieldCache.get(ri);
  };
  const stairs = building.vertical.filter(v => v.kind === 'stair').map(v => Object.fromEntries(Object.entries(v.rooms).map(([lc, id]) => [levelOf[lc], B.findIndex(r => r.id === id)])));

  // a walking path: steepest descent through a field, as a polyline
  function descend(li, field, x, y) {
    const g = grid.levels[li];
    let i = cellAt(g, x, y);
    if (i < 0 || field[i] >= flowField.INF) return null;
    const pts = [x, y]; let len = 0, px = x, py = y, guard = 0;
    while (field[i] > 0.01 && guard++ < 4000) {
      const cx = i % g.W, cy = (i / g.W) | 0; let best = i;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= g.W || ny >= g.H) continue;
        const j = ny * g.W + nx; if (field[j] < field[best]) best = j;
      }
      if (best === i) break;
      i = best;
      if (guard % 3 === 0 || field[i] <= 0.01) { const [qx, qy] = cellCentre(g, i); len += Math.hypot(qx - px, qy - py); pts.push(qx, qy); px = qx; py = qy; }
    }
    return { li, pts, len };
  }
  function route(fromLi, x, y, toRi) {
    const toLi = levelOf[B[toRi].level];
    if (fromLi === toLi) { const p = descend(fromLi, fieldTo(toRi), x, y); return p ? { legs: [p], len: p.len } : { legs: [], len: Math.hypot(B[toRi].x - x, B[toRi].y - y) }; }
    let best = null;
    for (const s of stairs) {
      if (s[fromLi] == null || s[toLi] == null || s[fromLi] < 0 || s[toLi] < 0) continue;
      const a = descend(fromLi, fieldTo(s[fromLi]), x, y); if (!a) continue;
      const sr = B[s[toLi]], b = descend(toLi, fieldTo(toRi), sr.x, sr.y); if (!b) continue;
      const len = a.len + b.len;
      if (!best || len < best.len) best = { legs: [a, b], len, storeys: Math.abs(toLi - fromLi) };
    }
    return best || { legs: [], len: 50, storeys: Math.abs(toLi - fromLi) };
  }

  // crews
  const entrance = B.findIndex(r => r.kind === 'entrance' && r.level === building.levels[0].code);
  const crews = [];
  for (const T of trades) for (let k = 0; k < T.crews; k++)
    crews.push({ id: crews.length, trade: T.index, name: `${T.name} ${k + 1}`, freeAt: 0, li: 0, x: B[entrance].x, y: B[entrance].y, ri: entrance, timeline: [], busy: 0 });

  // dispatch
  const nT = trades.length;
  const finish = trades.map(() => new Float64Array(B.length).fill(Infinity));  // finish time of trade at room
  const taken = trades.map(() => new Uint8Array(B.length));
  const busyUntil = new Float64Array(B.length);
  const left = trades.map(() => rooms.length);
  const releaseT = R => (o.release[R.zone] ?? 0) * 1440;
  const ready = (T, R) => T.index === 0 ? releaseT(R) : finish[T.index - 1][R.ri] + trades[T.index - 1].gap * 60;
  const tasks = [];
  let guard = 0;
  while (guard++ < 400000) {
    let c = null;
    for (const k of crews) if (k.freeAt < Infinity && (!c || k.freeAt < c.freeAt)) c = k;
    if (!c) break;
    const T = trades[c.trade];
    if (!left[T.index]) { c.freeAt = Infinity; continue; }
    const t = cal.nextWork(c.freeAt);
    let cand = [], next = Infinity;
    for (const R of rooms) {
      if (taken[T.index][R.ri]) continue;
      const rt = Math.max(ready(T, R), busyUntil[R.ri]);
      if (rt <= t) cand.push(R); else if (rt < next) next = rt;
    }
    if (!cand.length) { c.freeAt = next < Infinity ? Math.max(next, t + 10) : t + 60; continue; }
    const zMin = Math.min(...cand.map(R => R.zi));
    cand = cand.filter(R => R.zi === zMin);
    let best = null, bestD = Infinity;
    for (const R of cand) {
      const f = fieldTo(R.ri), g = grid.levels[R.level];
      const i = c.li === R.level ? cellAt(g, c.x, c.y) : -1;
      const d = i >= 0 && f[i] < flowField.INF ? f[i] : 500 + Math.abs(c.li - R.level) * 100 + Math.hypot(B[R.ri].x - c.x, B[R.ri].y - c.y);
      if (d < bestD) { bestD = d; best = R; }
    }
    const R = best, rt = route(c.li, c.x, c.y, R.ri);
    const walkMin = rt.len / (o.walk * 60) + (rt.storeys || 0) * o.stairMin;
    const t0 = cal.nextWork(t), arrive = t0 + walkMin;
    const hours = Math.max(o.minTaskH, R[T.qty] / T.rate);
    const start = cal.nextWork(arrive), end = cal.addWork(start, hours * 60);
    taken[T.index][R.ri] = 1; left[T.index]--;
    finish[T.index][R.ri] = end; busyUntil[R.ri] = end;
    const task = { trade: T.index, ri: R.ri, crew: c.id, start, end, hours, qty: R[T.qty] };
    tasks.push(task);
    if (rt.legs.length) c.timeline.push({ k: 'walk', t0, t1: arrive, legs: rt.legs, len: rt.len, storeys: rt.storeys || 0 });
    c.timeline.push({ k: 'work', t0: start, t1: end, ri: R.ri, li: R.level, task });
    c.busy += hours;
    c.li = R.level; c.x = B[R.ri].x; c.y = B[R.ri].y; c.ri = R.ri; c.freeAt = end;
  }

  // per-room stage timeline, per-wall timing
  for (const R of rooms) R.tasks = trades.map(T => tasks.find(k => k.trade === T.index && k.ri === R.ri));
  const end = Math.max(...tasks.map(k => k.end));
  const wallInfo = walls.map(W => {
    if (!W.sides.length) return { ...W, stud: null, board: Infinity, tape: Infinity, paint: Infinity };
    const Rs = W.sides.map(ri => roomByRi.get(ri));
    const first = key => Math.min(...Rs.map(R => R.tasks[trades.findIndex(t => t.key === key)]?.[key === 'stud' ? 'start' : 'end'] ?? Infinity));
    const framer = W.framer != null ? roomByRi.get(W.framer).tasks[0] : null;
    return { ...W, stud: framer ? [framer.start, framer.end] : null, board: first('board'), tape: first('tape'), paint: first('paint'),
             paintRoom: Rs.map(R => [R.tasks[5]?.end ?? Infinity, R.dept]).sort((a, b) => a[0] - b[0])[0] };
  });
  const zones = zoneOrder.map((z, zi) => ({ z, zi, rooms: rooms.filter(R => R.zi === zi) })).filter(Z => Z.rooms.length);

  // room cells (subsampled) for wandering at work
  const workSpots = new Map(rooms.map(R => {
    const g = grid.levels[R.level], cs = roomCells[R.ri].filter(i => !g.nearWall[i]);
    const pick = (cs.length ? cs : roomCells[R.ri]);
    const step = Math.max(1, Math.floor(pick.length / 24));
    return [R.ri, pick.filter((_, k) => k % step === 0).map(i => cellCentre(g, i))];
  }));

  return { o, cal, trades, grid, rooms, roomByRi, walls: wallInfo, zones, crews, tasks, end, levelOf, workSpots };
}

// ------------------------------------------------------------- playback helpers
const hash = (a, b, c) => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

// Where each member of a crew is at time t: [{x, y, li, walking}] or null (off site / not started).
export function crewAt(plan, c, t) {
  if (!plan.cal.isWork(t)) return null;
  const tl = c.timeline;
  let lo = 0, hi = tl.length - 1, e = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (tl[m].t0 <= t) { e = m; lo = m + 1; } else hi = m - 1; }
  if (e === null) return null;
  const E = tl[e], T = plan.trades[c.trade], out = [];
  if (E.k === 'walk' && t < E.t1) {
    const f = (t - E.t0) / Math.max(1e-6, E.t1 - E.t0), target = f * E.len;
    let acc = 0, pos = null;
    for (const L of E.legs) {
      if (acc + L.len >= target || L === E.legs[E.legs.length - 1]) {
        const d = Math.min(L.len, Math.max(0, target - acc)); let run = 0;
        for (let k = 2; k < L.pts.length; k += 2) {
          const ax = L.pts[k - 2], ay = L.pts[k - 1], bx = L.pts[k], by = L.pts[k + 1], s = Math.hypot(bx - ax, by - ay);
          if (run + s >= d) { const u = s ? (d - run) / s : 0; pos = [ax + (bx - ax) * u, ay + (by - ay) * u, L.li]; break; }
          run += s;
        }
        pos ||= [L.pts[L.pts.length - 2], L.pts[L.pts.length - 1], L.li];
        break;
      }
      acc += L.len;
    }
    for (let m = 0; m < T.gang; m++) out.push({ x: pos[0] + (m - (T.gang - 1) / 2) * 0.55, y: pos[1] + m * 0.35, li: pos[2], walking: true });
    return out;
  }
  // working (or waiting where the last task ended)
  const W = E.k === 'work' ? E : tl.slice(0, e).reverse().find(x => x.k === 'work');
  if (!W) return null;
  const spots = plan.workSpots.get(W.ri);
  const working = E.k === 'work' && t < E.t1;
  for (let m = 0; m < T.gang; m++) {
    if (!working) { const s = spots[(c.id + m) % spots.length]; out.push({ x: s[0] + m * 0.5, y: s[1], li: W.li, walking: false, idle: true }); continue; }
    const slot = Math.floor(t / 14), u = Math.min(1, (t - slot * 14) / 3);
    const a = spots[Math.floor(hash(c.id, m, slot - 1) * spots.length)], b = spots[Math.floor(hash(c.id, m, slot) * spots.length)];
    out.push({ x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, li: W.li, walking: u < 1 });
  }
  return out;
}

// Stage of a room at time t: index of the last finished trade (-1 none) and the trade in progress.
export function roomStage(plan, R, t) {
  let done = -1, active = -1, frac = 0;
  R.tasks.forEach((k, i) => {
    if (!k) return;
    if (k.end <= t) done = Math.max(done, i);
    else if (k.start <= t) { active = i; frac = (t - k.start) / (k.end - k.start); }
  });
  return { done, active, frac };
}
