// Grid heightfield physics + raycasts shared by the client (local player) and the server (bots, validation, hits).
// Mesh maps carry an additional 0.25 m fine collision grid (m.fine); when present it is authoritative for both
// movement and bullets, while the 1 m grid stays for rendering / bot navigation / editor tools.
import { WALL, WALL_TOP, PHYS, clamp } from './constants.js';

const SOLID = 32767, OPEN = 1e9;
const cmH = (h) => (h === SOLID ? WALL : h / 100);
const cmC = (c) => (c === SOLID ? OPEN : c / 100);
export function heightAt(m, x, z) {
  const f = m.fine;
  if (f) {
    const fx = Math.floor(x / f.cs), fz = Math.floor(z / f.cs);
    if (fx < 0 || fz < 0 || fx >= f.w || fz >= f.h) return WALL;
    return cmH(f.fh[fz * f.w + fx]);
  }
  const cx = Math.floor(x), cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= m.W || cz >= m.H) return WALL;
  const i = cz * m.W + cx, r = m.rampIdx[i];
  if (r >= 0) { const R = m.ramps[r]; const t = R.axis === 'x' ? (x - R.x0) / (R.x1 - R.x0) : (z - R.z0) / (R.z1 - R.z0); return R.h0 + (R.h1 - R.h0) * clamp(t, 0, 1); }
  return m.heights[i];
}
export function ceilAt(m, x, z) {
  const f = m.fine;
  if (f) {
    const fx = Math.floor(x / f.cs), fz = Math.floor(z / f.cs);
    if (fx < 0 || fz < 0 || fx >= f.w || fz >= f.h) return OPEN;
    return cmC(f.fc[fz * f.w + fx]);
  }
  const cx = Math.floor(x), cz = Math.floor(z);
  if (cx < 0 || cz < 0 || cx >= m.W || cz >= m.H) return -1e9;
  return m.ceil[cz * m.W + cx];
}
const PTS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [0.7071, -0.7071], [-0.7071, -0.7071]];
// Exact circle vs fine-grid cell overlap (far more reliable than 9 points for 0.25 m walls).
function fineFoot(m, x, z, r, fn) {
  const f = m.fine, cs = f.cs, k = Math.ceil(r / cs), r2 = r * r;
  const cx = Math.floor(x / cs), cz = Math.floor(z / cs);
  for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
    const fx = cx + dx, fz = cz + dz;
    if (fx < 0 || fz < 0 || fx >= f.w || fz >= f.h) { if (fn(SOLID, SOLID)) return true; continue; }
    const ax = fx * cs, az = fz * cs;
    const qx = x < ax ? ax : x > ax + cs ? ax + cs : x, qz = z < az ? az : z > az + cs ? az + cs : z;
    const ex = qx - x, ez = qz - z; if (ex * ex + ez * ez >= r2 - 1e-6) continue;
    const i = fz * f.w + fx; if (fn(f.fh[i], f.fc[i])) return true;
  }
  return false;
}
export function groundAt(m, x, z, r = PHYS.radius) {
  if (m.fine) {
    const hs = [];
    fineFoot(m, x, z, r, (fh) => { if (fh !== SOLID) hs.push(fh / 100); });
    if (!hs.length) return -1e9;
    hs.sort((a, b) => a - b);
    return hs[Math.min(hs.length - 1, Math.floor(hs.length * 0.6))];
  }
  let h = -1e9; for (const [a, b] of PTS) { const v = heightAt(m, x + a * r, z + b * r); if (v > h) h = v; } return h;
}
function ceilMin(m, x, z, r) {
  if (m.fine) { let c = 1e9; fineFoot(m, x, z, r, (fh, fc) => { const v = cmC(fc); if (v < c) c = v; }); return c; }
  let c = 1e9; for (const [a, b] of PTS) { const v = ceilAt(m, x + a * r, z + b * r); if (v < c) c = v; } return c;
}
// Door leaves that stay in place (kind 'static') are solid for characters: circle vs thin box.
function doorBlocks(m, x, z, feet, height, r) {
  const ds = m.doors; if (!ds) return false;
  for (const d of ds) {
    if (d.kind !== 'static' || feet + height <= d.y0 || feet >= d.y1) continue;
    const cx = x < d.x0 ? d.x0 : x > d.x1 ? d.x1 : x, cz = z < d.z0 ? d.z0 : z > d.z1 ? d.z1 : z;
    if ((x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r) return true;
  }
  return false;
}
export function canOccupy(m, x, z, feet, height, r = PHYS.radius) {
  if (doorBlocks(m, x, z, feet, height, r)) return false;
  if (m.fine) return !fineFoot(m, x, z, r, (fh, fc) => {
    if (fh === SOLID) return fc / 100 > feet + 0.12;              // wall column (up to its real top; low walls can be jumped over)
    if (fh / 100 > feet + PHYS.step) return true;                 // step / crate too tall
    return cmC(fc) < feet + height - 0.02;                        // head hits ceiling
  });
  for (const [a, b] of PTS) {
    const px = x + a * r, pz = z + b * r;
    if (heightAt(m, px, pz) > feet + PHYS.step) return false;
    if (ceilAt(m, px, pz) < feet + height - 0.02) return false;
  }
  return true;
}
// Advance a character. s: {x,y,z,vx,vy,vz,onGround,crouch}; inp: {wx,wz (world wish dir), jump, crouch, walk, speed}
// highest floor under the character's footprint if it stood at (x, z)
function footTop(m, x, z, r = PHYS.radius) {
  if (m.fine) { let h = -1e9; fineFoot(m, x, z, r, (fh) => { if (fh !== SOLID && fh / 100 > h) h = fh / 100; }); return h; }
  let h = -1e9; for (const [a, b] of PTS) { const v = heightAt(m, x + a * r, z + b * r); if (v > h) h = v; } return h;
}
// A blocked move only kills horizontal speed when the obstacle is out of reach. While jumping at a ledge the player keeps
// their momentum, so they glide onto the top as soon as the feet clear it (previously speed was zeroed on first contact and
// the player dropped back down in front of crates/containers).
function canClimb(m, s, x, z) {
  if (s.onGround) return false;
  const reach = s.y + PHYS.step + (s.vy > 0 ? (s.vy * s.vy) / (2 * PHYS.gravity) : 0) + 0.1;
  return footTop(m, x, z) <= reach;
}
export function stepMove(m, s, inp, dt) {
  const wantCrouch = !!inp.crouch;
  if (!wantCrouch && s.crouch && ceilMin(m, s.x, s.z, PHYS.radius) < s.y + PHYS.height) s.crouch = true; else s.crouch = wantCrouch;
  const height = s.crouch ? PHYS.crouchHeight : PHYS.height;
  let wl = Math.hypot(inp.wx || 0, inp.wz || 0); const wx = wl > 0 ? inp.wx / wl : 0, wz = wl > 0 ? inp.wz / wl : 0;
  const maxSpeed = (inp.speed || 6.35) * (s.crouch ? 0.34 : inp.walk ? 0.52 : 1) * (wl > 0 ? 1 : 0);
  if (s.onGround) {
    const sp = Math.hypot(s.vx, s.vz);
    if (sp > 0) { const drop = Math.max(sp, 1.6) * PHYS.friction * dt; const ns = Math.max(0, sp - drop) / sp; s.vx *= ns; s.vz *= ns; }
    const cur = s.vx * wx + s.vz * wz, add = maxSpeed - cur;
    if (add > 0) { const a = Math.min(add, PHYS.accel * maxSpeed * dt); s.vx += wx * a; s.vz += wz * a; }
    if (inp.jump) { s.vy = PHYS.jumpV; s.onGround = false; }
  } else {
    const ws = Math.min(maxSpeed, PHYS.airCap), cur = s.vx * wx + s.vz * wz, add = ws - cur;
    if (add > 0) { const a = Math.min(add, PHYS.airAccel * maxSpeed * dt); s.vx += wx * a; s.vz += wz * a; }
  }
  const dist = Math.hypot(s.vx, s.vz) * dt, n = Math.max(1, Math.ceil(dist / (m.fine ? 0.12 : 0.2)));
  for (let k = 0; k < n; k++) {
    const nx = s.x + (s.vx * dt) / n; if (canOccupy(m, nx, s.z, s.y, height)) s.x = nx; else if (!canClimb(m, s, nx, s.z)) s.vx = 0;
    const nz = s.z + (s.vz * dt) / n; if (canOccupy(m, s.x, nz, s.y, height)) s.z = nz; else if (!canClimb(m, s, s.x, nz)) s.vz = 0;
  }
  const g = groundAt(m, s.x, s.z);
  if (s.onGround) {
    if (g >= s.y - 0.6 && g <= s.y + PHYS.step + 0.01) s.y = g; else s.onGround = false;
  }
  if (!s.onGround) {
    s.vy -= PHYS.gravity * dt; s.y += s.vy * dt;
    if (s.y <= g) { s.y = g; s.vy = 0; s.onGround = true; s.landed = true; }
  }
  const c = ceilMin(m, s.x, s.z, PHYS.radius);
  if (s.y + height > c) { s.y = Math.max(g, c - height); if (s.vy > 0) s.vy = 0; }
  return s;
}
function cellTop(m, cx, cz) {
  const i = cz * m.W + cx, h = m.heights[i];
  return h >= WALL ? WALL_TOP : h;
}
// Ray vs the collision grid. Returns {t, n:[x,y,z]} where t = maxDist if nothing hit.
// For mesh maps this walks the 0.25 m fine cells; for classic maps the 1 m grid with sloped ramps.
function rayGrid(m, o, d, maxDist) {
  const f = m.fine, cs = f ? f.cs : 1, GW = f ? f.w : m.W, GH = f ? f.h : m.H;
  let cx = Math.floor(o[0] / cs), cz = Math.floor(o[2] / cs);
  const sx = d[0] > 0 ? 1 : -1, sz = d[2] > 0 ? 1 : -1;
  const tdx = d[0] !== 0 ? Math.abs(cs / d[0]) : Infinity, tdz = d[2] !== 0 ? Math.abs(cs / d[2]) : Infinity;
  let tmx = d[0] !== 0 ? ((cx + (d[0] > 0 ? 1 : 0)) * cs - o[0]) / d[0] : Infinity;
  let tmz = d[2] !== 0 ? ((cz + (d[2] > 0 ? 1 : 0)) * cs - o[2]) / d[2] : Infinity;
  let t = 0, axis = -1;
  const side = () => (axis === 0 ? [-sx, 0, 0] : [0, 0, -sz]);
  for (let it = 0; it < (f ? 2600 : 512); it++) {
    if (cx < 0 || cz < 0 || cx >= GW || cz >= GH) return { t, n: side() };
    const i = cz * GW + cx, tn = Math.min(tmx, tmz, maxDist);
    const y0 = o[1] + d[1] * t, y1 = o[1] + d[1] * tn;
    if (f) {
      const fh = f.fh[i], fc = f.fc[i], cl = cmC(fc);
      if (fh === SOLID) { if (t > 0 && y0 < cl - 1e-4) return { t, n: side() }; }
      else {
        const top = cmH(fh);
        if (t > 0 && (y0 < top - 1e-4 || y0 > cl + 1e-4)) return { t, n: side() };
        if (y1 < top && d[1] < 0) { const th = (top - o[1]) / d[1]; if (th >= t - 1e-6) return { t: Math.max(t, th), n: [0, 1, 0] }; }
      }
      if (y1 > cl && d[1] > 0) { const th = (cl - o[1]) / d[1]; if (th >= t - 1e-6) return { t: Math.max(t, th), n: [0, -1, 0] }; }
    } else {
      const cl = m.ceil[i], ri = m.rampIdx[i];
      if (ri >= 0) {
        const R = m.ramps[ri], ax = R.axis === 'x', c0 = ax ? R.x0 : R.z0, c1 = ax ? R.x1 : R.z1, k = (R.h1 - R.h0) / (c1 - c0);
        const oc = ax ? o[0] : o[2], dc = ax ? d[0] : d[2];
        const top0 = R.h0 + k * (clamp(oc + dc * t, c0, c1) - c0), top1 = R.h0 + k * (clamp(oc + dc * tn, c0, c1) - c0);
        if (t > 0 && (y0 < top0 - 1e-4 || y0 > cl + 1e-4)) return { t, n: side() };                 // ran into the side of the ramp block
        const f0 = y0 - top0, f1 = y1 - top1;
        if (f1 < 0 && f0 >= -1e-4) {                                                                  // crosses the sloped surface inside this cell
          const th = Math.min(tn, t + (f0 / (f0 - f1)) * (tn - t)), l = Math.hypot(k, 1);
          return { t: Math.max(t, th), n: ax ? [-k / l, 1 / l, 0] : [0, 1 / l, -k / l] };
        }
      } else {
        const top = cellTop(m, cx, cz);
        if (t > 0 && (y0 < top - 1e-4 || y0 > cl + 1e-4)) return { t, n: side() };
        if (y1 < top && d[1] < 0) { const th = (top - o[1]) / d[1]; if (th >= t - 1e-6) return { t: Math.max(t, th), n: [0, 1, 0] }; }
      }
      if (y1 > cl && d[1] > 0) { const th = (cl - o[1]) / d[1]; if (th >= t - 1e-6) return { t: Math.max(t, th), n: [0, -1, 0] }; }
    }
    if (tn >= maxDist) return { t: maxDist, n: null };
    if (tmx < tmz) { t = tmx; tmx += tdx; cx += sx; axis = 0; } else { t = tmz; tmz += tdz; cz += sz; axis = 2; }
  }
  return { t: maxDist, n: null };
}
// Ray vs door leaves that are currently shut (static leaves and closed auto doors). Slab test on a thin box.
export function rayDoors(m, o, d, maxT) {
  let best = null; const ds = m.doors; if (!ds) return null;
  for (const dr of ds) {
    if (!dr.solid) continue;
    const lo = [dr.x0, dr.y0, dr.z0], hi = [dr.x1, dr.y1, dr.z1]; let t0 = 0, t1 = maxT, na = -1, ns = 0, miss = false;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(d[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) { miss = true; break; } continue; }
      let ta = (lo[a] - o[a]) / d[a], tb = (hi[a] - o[a]) / d[a], sg = -1;
      if (ta > tb) { const q = ta; ta = tb; tb = q; sg = 1; }
      if (ta > t0) { t0 = ta; na = a; ns = sg; }
      if (tb < t1) t1 = tb;
      if (t0 > t1) { miss = true; break; }
    }
    if (miss || na < 0 || t0 > maxT) continue;      // na < 0: the ray starts inside the leaf, ignore it
    if (!best || t0 < best.t) { const n = [0, 0, 0]; n[na] = ns; best = { t: t0, tExit: t1, n, door: dr }; }
  }
  return best;
}
export function rayWorld(m, o, d, maxDist) {
  const g = rayGrid(m, o, d, maxDist), dh = m.doors && m.doors.length ? rayDoors(m, o, d, g.t) : null;
  return dh && dh.t < g.t ? { t: dh.t, n: dh.n, door: dh } : g;
}
// ---- bullet penetration (wallbang) ----
// Max thickness (m) of solid a bullet can punch through; scales with the weapon's `pen`.
export const penDist = (pen) => 0.35 + (pen || 0);   // AK 1.1 m, M4 1.05 m, Glock 0.8 m, AWP 1.3 m: a 1 m crate / 1-cell wall can be shot through, thick walls cannot
function solidPoint(m, x, y, z) {
  if (m.fine) {
    const f = m.fine, fx = Math.floor(x / f.cs), fz = Math.floor(z / f.cs);
    if (fx < 0 || fz < 0 || fx >= f.w || fz >= f.h) return true;
    const i = fz * f.w + fx, fh = f.fh[i], fc = cmC(f.fc[i]);
    return fh === SOLID ? y < fc : (y < cmH(fh) - 1e-4 || y > fc + 1e-4);
  }
  if (x < 0 || z < 0 || x >= m.W || z >= m.H) return true;
  return y < heightAt(m, x, z) - 1e-4 || y > ceilAt(m, x, z) + 1e-4;
}
// Traces a bullet through up to 2 walls/doors/crates. Returns
//   segs:    [{t0,t1,mul}] stretches of open air the bullet flies through (mul = damage left after each punch-through)
//   entries: [{t,p,n}] where it punched into a wall (for impact marks)
//   end:     {t,n} where it finally stopped (n null = max range)
//   first:   {t,n} the first thing it hit
export function traceBullet(m, o, d, maxDist, pen = 0) {
  const segs = [], entries = [], thickMax = penDist(pen); let base = 0, mul = 1, first = null, end = null;
  for (let pass = 0; pass < 3; pass++) {
    const from = [o[0] + d[0] * base, o[1] + d[1] * base, o[2] + d[2] * base];
    const w = rayWorld(m, from, d, maxDist - base), tEnd = base + w.t;
    segs.push({ t0: base, t1: tEnd, mul });
    if (!first) first = { t: tEnd, n: w.n };
    end = { t: tEnd, n: w.n };
    if (!w.n || pass === 2 || w.n[1] !== 0 || tEnd >= maxDist - 0.1) break;            // range / floor / ceiling: no punch-through
    let thick = -1;
    if (w.door) thick = w.door.tExit - w.t + 0.01;
    else for (let s = 0.04; s <= thickMax + 1e-6; s += 0.04) {
      const px = from[0] + d[0] * (w.t + s), py = from[1] + d[1] * (w.t + s), pz = from[2] + d[2] * (w.t + s);
      if (!solidPoint(m, px, py, pz)) { thick = s; break; }
    }
    if (thick < 0 || thick > thickMax) break;                                            // too thick for this weapon
    entries.push({ t: tEnd, p: [o[0] + d[0] * tEnd, o[1] + d[1] * tEnd, o[2] + d[2] * tEnd], n: w.n });
    mul = Math.max(0.25, mul * 0.9 * (1 - 0.45 * (thick / thickMax)));
    base = tEnd + thick;
    if (base >= maxDist - 0.1) break;
  }
  return { segs, entries, end, first };
}
// ---- auto doors (a closed door across a passage swings open when somebody is close) ----
export function updateDoors(m, actors, dt) {
  const ds = m.doors; if (!ds) return;
  for (const dr of ds) {
    if (dr.kind !== 'auto') continue;
    let near = false;
    for (const a of actors) if (Math.abs(a.y - dr.y0) < 2.6 && Math.hypot(a.x - dr.cx, a.z - dr.cz) < dr.reach) { near = true; break; }
    dr.open = clamp(dr.open + clamp((near ? 1 : 0) - dr.open, -dt * 3, dt * 4), 0, 1);
    dr.solid = dr.open < 0.6;
  }
}
export function hasLOS(m, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-3) return true; d[0] /= L; d[1] /= L; d[2] /= L;
  return rayWorld(m, a, d, L).t >= L - 0.05;
}
// Hitboxes: head sphere + body cylinder. p: {x,y,z,crouch}
export function hitShape(p) {
  const H = p.crouch ? PHYS.crouchHeight : PHYS.height;
  // Match the visible character head more closely. The old 0.17m sphere
  // was too small/high, so shots aimed at the forehead could fall through
  // to the neck/upper body.
  const hr = p.crouch ? 0.18 : 0.20;
  return { H, hy: p.y + H - 0.13, hr, top: p.y + H - 0.34, r: 0.27 };
}
export function rayPlayer(o, d, p, maxT) {
  const s = hitShape(p); let best = null;
  // head
  const ox = o[0] - p.x, oy = o[1] - s.hy, oz = o[2] - p.z;
  const b = ox * d[0] + oy * d[1] + oz * d[2], c = ox * ox + oy * oy + oz * oz - s.hr * s.hr, disc = b * b - c;
  if (disc >= 0) { const t = -b - Math.sqrt(disc); if (t > 0 && t < maxT) best = { t, part: 'head' }; }
  // body cylinder (vertical)
  const a2 = d[0] * d[0] + d[2] * d[2];
  if (a2 > 1e-8) {
    const bx = o[0] - p.x, bz = o[2] - p.z, bb = bx * d[0] + bz * d[2], cc = bx * bx + bz * bz - s.r * s.r, dd = bb * bb - a2 * cc;
    if (dd >= 0) {
      const t = (-bb - Math.sqrt(dd)) / a2, y = o[1] + d[1] * t;
      if (t > 0 && t < maxT && y >= p.y && y <= s.top && (!best || t < best.t)) {
        const f = (y - p.y) / s.H; best = { t, part: f > 0.6 ? 'chest' : f > 0.45 ? 'stomach' : 'legs' };
      }
    }
  }
  if (d[1] < 0) { // through the shoulders from above
    const t = (s.top - o[1]) / d[1];
    if (t > 0 && t < maxT && (!best || t < best.t)) { const x = o[0] + d[0] * t - p.x, z = o[2] + d[2] * t - p.z; if (x * x + z * z <= s.r * s.r) best = { t, part: 'chest' }; }
  }
  return best;
}