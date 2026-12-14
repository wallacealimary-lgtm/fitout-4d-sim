// Headless check of the fit-out sim: plans the whole programme and prints the key numbers.
//   node test_fitout.mjs
import { readFileSync } from 'node:fs';
import { planFitout } from './engine/fitout.js';

const b = JSON.parse(readFileSync(new URL('./buildings/RCH.building.json', import.meta.url)));
const t0 = performance.now();
const P = planFitout(b);
const ms = Math.round(performance.now() - t0);
const d = t => { const x = P.cal.date(t); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
console.log(`planned ${P.rooms.length} rooms, ${P.tasks.length} tasks, ${P.crews.length} crews in ${ms} ms`);
console.log(`start ${d(0)}  finish ${d(P.end)}  (RCH programme: fit-out 2027-08-04 to 2028-01-24)`);
const area = P.rooms.reduce((a, R) => a + R.floor, 0), lining = P.rooms.reduce((a, R) => a + R.lining, 0), frame = P.rooms.reduce((a, R) => a + R.frame, 0);
console.log(`floor ${Math.round(area)} m², lining ${Math.round(lining)} m², framing ${Math.round(frame)} m²`);
for (const T of P.trades) {
  const ks = P.tasks.filter(k => k.trade === T.index), cs = P.crews.filter(c => c.trade === T.index);
  const first = Math.min(...ks.map(k => k.start)), last = Math.max(...ks.map(k => k.end));
  const workdays = cs.reduce((a, c) => a + c.busy, 0) / 8.5;
  console.log(`  ${T.name.padEnd(20)} ${String(ks.length).padStart(4)} rooms  ${d(first)} → ${d(last)}  ${String(T.crews).padStart(2)} crews  ${Math.round(workdays)} crew-days`);
}
for (const Z of P.zones) {
  const done = Math.max(...Z.rooms.map(R => R.tasks[R.tasks.length - 1]?.end ?? 0));
  console.log(`  zone ${Z.z.padEnd(6)} ${String(Z.rooms.length).padStart(3)} rooms  handed over ${d(done)}`);
}
const missing = P.rooms.filter(R => R.tasks.some(k => !k)).length;
const walks = P.crews.reduce((a, c) => a + c.timeline.filter(e => e.k === 'walk').length, 0);
const unrouted = P.crews.reduce((a, c) => a + c.timeline.filter(e => e.k === 'walk' && !e.legs.length).length, 0);
console.log(`rooms missing a trade: ${missing}; walks ${walks} (${unrouted} without a path)`);
if (missing) process.exit(1);
