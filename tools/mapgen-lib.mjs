// Authoring helpers for the organic, non-boxy map generators in tools/make-*.mjs.
// Areas are 1 m grid rects; polygons / ellipses / wall segments are scanline-rasterised into
// tight horizontal runs so angled streets, curved courtyards and round towers stay compact.
export const MAT = { WALL: 0, SAND: 1, TILE: 2, TUNNEL: 3, CRATE: 4, PLANK: 5, DARK: 6, COBBLE: 7, GRASS: 8, CONCRETE: 9, METAL: 10, SNOW: 11, ASPHALT: 12 };
const WALL = 99;

export class MapBuilder {
  constructor(id, name, W, H, theme, extra = {}) {
    this.W = W; this.H = H;
    this.d = {
      id, name, size: [W, H], theme,
      skyline: { min: 6, range: 3, edge: 10 },
      areas: [], ramps: [], roofs: [], crates: [], doors: [], lamps: [], props: [], decals: [], wallZones: [],
      sites: {}, spawns: { T: [], CT: [] }, yaw: { T: 0, CT: Math.PI }, callouts: [], ...extra,
    };
  }
  rect(x0, z0, x1, z1, h = 0, mat = MAT.SAND) {
    const a = Math.max(0, Math.floor(Math.min(x0, x1))), b = Math.min(this.W, Math.ceil(Math.max(x0, x1)));
    const c = Math.max(0, Math.floor(Math.min(z0, z1))), e = Math.min(this.H, Math.ceil(Math.max(z0, z1)));
    if (a < b && c < e) this.d.areas.push([a, c, b, e, h, mat]);
    return this;
  }
  wall(x0, z0, x1, z1) { return this.rect(x0, z0, x1, z1, WALL, 0); }
  // Scanline-fill a polygon into merged 1m-tall horizontal runs.
  poly(pts, h = 0, mat = MAT.SAND) {
    let zMin = 1e9, zMax = -1e9;
    for (const [, z] of pts) { zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
    for (let z = Math.max(0, Math.floor(zMin)); z < Math.min(this.H, Math.ceil(zMax)); z++) {
      const zz = z + 0.5, xs = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % pts.length];
        if ((z1 <= zz && z2 > zz) || (z2 <= zz && z1 > zz)) xs.push(x1 + (zz - z1) * (x2 - x1) / (z2 - z1));
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) this.rect(Math.floor(xs[i]), z, Math.ceil(xs[i + 1]), z + 1, h, mat);
    }
    return this;
  }
  cutPoly(pts) { return this.poly(pts, WALL, 0); }
  ellipse(cx, cz, rx, rz, h = 0, mat = MAT.SAND, seg = 28) {
    const pts = []; for (let i = 0; i < seg; i++) { const a = i * Math.PI * 2 / seg; pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); }
    return this.poly(pts, h, mat);
  }
  cutEllipse(cx, cz, rx, rz) { return this.ellipse(cx, cz, rx, rz, WALL, 0); }
  // Thick angled wall from (x0,z0) to (x1,z1). Great for non-axis-aligned streets & bastions.
  wallSeg(x0, z0, x1, z1, thick = 2, h = WALL) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L * thick / 2, nz = dx / L * thick / 2;
    return this.poly([[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]], h, 0);
  }
  // Angled open street carved out of solid rock.
  path(x0, z0, x1, z1, halfWidth, h = 0, mat = MAT.COBBLE) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L * halfWidth, nz = dx / L * halfWidth;
    return this.poly([[x0 + nx, z0 + nz], [x1 + nx, z1 + nz], [x1 - nx, z1 - nz], [x0 - nx, z0 - nz]], h, mat);
  }
  ramp(x0, z0, x1, z1, h0, h1, axis, mat = MAT.SAND) { this.d.ramps.push([x0, z0, x1, z1, h0, h1, axis, mat]); return this; }
  roof(x0, z0, x1, z1, c) { this.d.roofs.push([x0, z0, x1, z1, c]); return this; }
  box(x, z, w, dd, h, kind = 'crate', color) { this.d.crates.push(color ? [x, z, w, dd, h, kind, color] : [x, z, w, dd, h, kind]); return this; }
  prop(kind, x, z, a = 0, s = 1, color, yo = 0) { this.d.props.push(color !== undefined ? [kind, x, z, a, s, color, yo] : [kind, x, z, a, s]); return this; }
  lamp(x, z, y = 4.0, color = '#ffd9a0', power = 1, range = 13) { this.d.lamps.push([x, z, y, color, power, range]); return this; }
  decal(x0, z0, x1, z1, color) { this.d.decals.push([x0, z0, x1, z1, color]); return this; }
  zone(x0, z0, x1, z1, h) { this.d.wallZones.push([x0, z0, x1, z1, h]); return this; }
  // Open blue doors lying flat against the jambs of a doorway, with a covered lintel.
  doorsZ(x, z0, x1, h = 3.3, roofDepth = 0) {
    this.d.doors.push([x, z0, x + 0.1, z0 + 2.8, h], [x1 - 0.1, z0, x1, z0 + 2.8, h]);
    if (roofDepth) this.roof(x, z0, x1, z0 + roofDepth, h + 0.45);
    return this;
  }
  doorsX(z, x0, x1, h = 3.3, roofDepth = 0) {
    this.d.doors.push([x0, z, x0 + 2.8, z + 0.1, h], [x1 - 2.8, z, x1, z + 0.1, h]);
    if (roofDepth) this.roof(x0, z, x1, z + roofDepth, h + 0.45);
    return this;
  }
  spawnGrid(t, x, z, cols, rows, dx, dz) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) this.d.spawns[t].push([Math.floor(x + c * dx), Math.floor(z + r * dz)]);
    return this;
  }
  callout(name, x0, z0, x1, z1) { this.d.callouts.push([name, x0, z0, x1, z1]); return this; }
  finish() { return this.d; }
}
