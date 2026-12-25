#!/usr/bin/env node
// Validate the 0.25 m fine collision grid: spawns, T->CT connectivity, bullet rays, movement.
import fs from 'fs';
import { buildMap } from '../shared/maps.js';
import { canOccupy, groundAt, rayWorld, stepMove } from '../shared/physics.js';
import { PHYS } from '../shared/constants.js';
import { validateMap } from '../shared/mapkit.js';

const def = JSON.parse(fs.readFileSync('maps/dust2_cs.json', 'utf8'));
const m = buildMap(def);
console.log('fine loaded:', !!m.fine, m.fine && [m.fine.w, m.fine.h, m.fine.cs]);
if (!m.fine) throw new Error('fine collision not loaded');
const f = m.fine, cs = f.cs, SOLID = 32767;
console.log('validateMap:', validateMap(m).filter((r) => r.level !== 'info').map((r) => r.level + ': ' + r.msg));

for (const t of ['T', 'CT']) {
  let bad = 0;
  def.spawns[t].forEach(([x, z], i) => {
    const X = x + 0.5, Z = z + 0.5, g = groundAt(m, X, Z, 0.3);
    if (!canOccupy(m, X, Z, g + 0.06, PHYS.height, 0.3)) { bad++; console.log('BAD SPAWN', t, i, X, Z, g); }
  });
  console.log('spawns', t, def.spawns[t].length, 'bad', bad);
}

// BFS over fine walkable cells from T spawn to CT spawn
const N = f.w * f.h, dist = new Int32Array(N).fill(-1);
const start = Math.floor((def.spawns.T[0][0] + 0.5) / cs) + Math.floor((def.spawns.T[0][1] + 0.5) / cs) * f.w;
dist[start] = 0; const q = [start]; let head = 0;
for (; head < q.length; head++) {
  const c = q[head], x = c % f.w, z = (c - x) / f.w, feet = f.fh[c] / 100;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const a = x + dx, b = z + dz; if (a < 0 || b < 0 || a >= f.w || b >= f.h) continue;
    const j = b * f.w + a, h = f.fh[j]; if (h === SOLID || Math.abs(h / 100 - feet) > 0.55) continue;
    const c2 = f.fc[j] === SOLID ? 1e9 : f.fc[j] / 100; if (c2 - h / 100 < PHYS.height + 0.05) continue;
    if (!canOccupy(m, a * cs + cs / 2, b * cs + cs / 2, h / 100 + 0.01, PHYS.height, 0.35)) continue;
    if (dist[j] < 0) { dist[j] = dist[c] + 1; q.push(j); }
  }
}
const ct = Math.floor((def.spawns.CT[0][0] + 0.5) / cs) + Math.floor((def.spawns.CT[0][1] + 0.5) / cs) * f.w;
console.log('fine walkable cells', q.length, 'T->CT reachable', dist[ct] >= 0, 'steps', dist[ct], '~metres', (dist[ct] * cs).toFixed(1));

// 360 horizontal shots from T spawn eye: every hit must land on a fine wall / ceiling / raised floor face
let hits = 0, badHits = 0, far = 0;
const [sx, sz] = [def.spawns.T[0][0] + 0.5, def.spawns.T[0][1] + 0.5], sy = groundAt(m, sx, sz) + PHYS.eye;
for (let i = 0; i < 360; i++) {
  const a = i * Math.PI / 180, d = [Math.cos(a), 0, Math.sin(a)], r = rayWorld(m, [sx, sy, sz], d, 60);
  if (!r.n) { far++; continue; }
  hits++;
  const hx = sx + d[0] * r.t, hz = sz + d[2] * r.t;
  const fx = Math.floor(hx / cs), fz = Math.floor(hz / cs);
  const solidAdjacent = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dz]) => {
    const ax = fx + dx, az = fz + dz; if (ax < 0 || az < 0 || ax >= f.w || az >= f.h) return true;
    const j = az * f.w + ax;
    return f.fh[j] === SOLID || (f.fc[j] !== SOLID && f.fc[j] / 100 < sy) || (f.fh[j] !== SOLID && f.fh[j] / 100 > sy);
  });
  if (!solidAdjacent) { badHits++; if (badHits < 8) console.log('RAY HIT NO SOLID', i, r.t.toFixed(2), hx.toFixed(2), hz.toFixed(2), r.n); }
}
console.log('rays: hit', hits, 'open sky', far, 'hits not adjacent to fine solid', badHits);

// Random-walk simulation from every spawn: no illegal position or wall penetration
let badMove = 0, steps = 0;
for (const t of ['T', 'CT']) for (let k = 0; k < 40; k++) {
  const sp = def.spawns[t][k % def.spawns[t].length];
  const s = { x: sp[0] + 0.5, y: groundAt(m, sp[0] + 0.5, sp[1] + 0.5), z: sp[1] + 0.5, vx: 0, vy: 0, vz: 0, onGround: true, crouch: false };
  const a = (k * 37) % 360 * Math.PI / 180;
  for (let i = 0; i < 80; i++) {
    stepMove(m, s, { wx: Math.cos(a), wz: Math.sin(a), speed: 6.35 }, 0.05); steps++;
    if (!canOccupy(m, s.x, s.z, s.y + 0.06, PHYS.height, 0.3)) { badMove++; if (badMove < 5) console.log('BAD MOVE', t, k, i, s.x.toFixed(2), s.y.toFixed(2), s.z.toFixed(2)); break; }
  }
}
console.log('simulated', steps, 'steps; illegal positions', badMove);
if (badMove || badHits || dist[ct] < 0) process.exit(1);
