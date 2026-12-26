// Procedural canvas textures: Dust II sandstone, pavers, crates, blue doors, urban/concrete/metal.
// Every canvas is drawn once and cached by key, so switching maps or quality never redraws a 512x512 texture.
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const CANVASES = new Map();
function canvas(w, h = w) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
// cachedCanvas(key, w, h, draw) -> a reusable canvas (drawing code must fully reset/repaint it)
function cachedCanvas(key, w, h, draw) {
  let c = CANVASES.get(key);
  if (!c) { const pair = canvas(w, h); c = pair[0]; draw(pair[1], w, h); CANVASES.set(key, c); }
  return c;
}
function noiseLayer(ctx, w, h, r, amount, seed, scale = 1) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, R = rng(seed);
  const gw = Math.ceil(w / (8 * scale)) + 2, gh = Math.ceil(h / (8 * scale)) + 2, g = new Float32Array(gw * gh).map(() => R());
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = x / (8 * scale), fy = y / (8 * scale), ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
    const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], e = g[(iy + 1) * gw + ix + 1];
    const v = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + e * tx) * ty;
    const n = (v - 0.5) * amount + (R() - 0.5) * r; const i = (y * w + x) * 4;
    d[i] += n; d[i + 1] += n * 0.95; d[i + 2] += n * 0.85;
  }
  ctx.putImageData(img, 0, 0);
}
function tex(c, rep = 1, srgb = true) {
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep);
  t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}

// Build a lightweight tangent-space normal map from the procedural texture itself.
// This gives high/medium presets small-scale brick, plaster and stone relief without external assets.
export function normalFrom(colorTex, strength = 0.55) {
  const c = colorTex?.image;
  if (!c || !c.getContext) return null;
  const key = `n:${c.width}x${c.height}:${strength}`;
  if (c.userData?.[key]) {
    const n = new THREE.CanvasTexture(c.userData[key]);
    n.wrapS = n.wrapT = THREE.RepeatWrapping; n.repeat.copy(colorTex.repeat); n.anisotropy = colorTex.anisotropy;
    n.needsUpdate = true; return n;
  }
  const ctx = c.getContext('2d');
  const src = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = cachedCanvas(key, c.width, c.height, () => {});
  const ox = out.getContext('2d'); const img = ox.createImageData(c.width, c.height); const d = img.data;
  const W = c.width, H = c.height;
  const lum = (i) => (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const xm = (x - 1 + W) % W, xp = (x + 1) % W, ym = (y - 1 + H) % H, yp = (y + 1) % H;
    const dx = (lum((y * W + xp) * 4) - lum((y * W + xm) * 4)) * strength;
    const dy = (lum((yp * W + x) * 4) - lum((ym * W + x) * 4)) * strength;
    const l = Math.hypot(dx, dy, 1) || 1, i = (y * W + x) * 4;
    d[i] = (dx / l * 0.5 + 0.5) * 255; d[i + 1] = (dy / l * 0.5 + 0.5) * 255; d[i + 2] = (1 / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ox.putImageData(img, 0, 0); (c.userData ||= {})[key] = out;
  const n = new THREE.CanvasTexture(out); n.wrapS = n.wrapT = THREE.RepeatWrapping; n.repeat.copy(colorTex.repeat); n.anisotropy = colorTex.anisotropy; n.needsUpdate = true;
  return n;
}

// Roughness map derived from the colour texture's luminance: mortar / dirt / recesses read rougher,
// smooth worn stone and painted metal read slightly glossier. No extra image bytes on disk.
export function roughnessFrom(colorTex, base = 0.72, contrast = 0.22) {
  const c = colorTex?.image; if (!c || !c.getContext) return null;
  const key = `r:${c.width}x${c.height}:${base}:${contrast}`;
  const out = cachedCanvas(key, c.width, c.height, (ox, W, H) => {
    const src = c.getContext('2d').getImageData(0, 0, W, H).data;
    const img = ox.createImageData(W, H), d = img.data;
    for (let i = 0; i < W * H; i++) {
      const l = (src[i * 4] * 0.299 + src[i * 4 + 1] * 0.587 + src[i * 4 + 2] * 0.114) / 255;
      const v = Math.max(0.18, Math.min(1, base + (0.5 - l) * contrast));
      const b = v * 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = b; d[i * 4 + 3] = 255;
    }
    ox.putImageData(img, 0, 0);
  });
  const t = new THREE.CanvasTexture(out); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.copy(colorTex.repeat); t.anisotropy = colorTex.anisotropy; t.needsUpdate = true; return t;
}

export function sandstone(base = '#d8b47c', seed = 7) {
  const S = 512;
  const c = cachedCanvas(`sandstone:${base}:${seed}`, S, S, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, S, S);
    const R = rng(seed); const rowH = 64;
    for (let row = 0; row < S / rowH; row++) {
      let px = -Math.floor(R() * 80);
      while (px < S) {
        const bw = 90 + Math.floor(R() * 90), tint = (R() - 0.5) * 30;
        x.fillStyle = `rgba(${tint > 0 ? 255 : 60},${tint > 0 ? 235 : 40},${tint > 0 ? 200 : 20},${Math.abs(tint) / 150})`;
        x.fillRect(px + 2, row * rowH + 2, bw - 4, rowH - 4);
        // recessed mortar, bevel highlight and subtle weathering on each stone block
        x.fillStyle = 'rgba(78,52,26,0.5)'; x.fillRect(px, row * rowH, bw, 3); x.fillRect(px, row * rowH, 3, rowH);
        x.fillStyle = 'rgba(255,242,214,0.24)'; x.fillRect(px + 3, row * rowH + 3, bw - 6, 2); x.fillRect(px + 3, row * rowH + 3, 2, rowH - 6);
        x.fillStyle = 'rgba(95,65,32,0.14)'; x.fillRect(px + 4, row * rowH + rowH - 6, bw - 8, 3);
        if (R() < 0.4) { x.fillStyle = 'rgba(80,50,25,0.24)'; x.beginPath(); x.arc(px + R() * bw, row * rowH + R() * rowH, 3 + R() * 9, 0, 7); x.fill(); }
        if (R() < 0.16) { x.strokeStyle = 'rgba(70,45,22,0.3)'; x.lineWidth = 1; x.beginPath(); const cx = px + R() * bw, cy = row * rowH + R() * rowH; x.moveTo(cx, cy); x.lineTo(cx + (R() - 0.5) * 35, cy + (R() - 0.5) * 26); x.stroke(); }
        px += bw;
      }
    }
    noiseLayer(x, S, S, 18, 34, seed + 1, 2);
    // wind-blown dust streaks
    const R2 = rng(seed + 30);
    for (let k = 0; k < 18; k++) { const gx = R2() * S; x.fillStyle = `rgba(245,225,185,${0.04 + R2() * 0.07})`; x.fillRect(gx, 0, 4 + R2() * 16, S); }
  });
  return tex(c);
}
export function plaster(base = '#e0c597', seed = 3) {
  const S = 512;
  const c = cachedCanvas(`plaster:${base}:${seed}`, S, S, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, S, S);
    noiseLayer(x, S, S, 14, 40, seed, 4); const R = rng(seed + 9);
    x.strokeStyle = 'rgba(110,80,45,0.32)'; x.lineWidth = 1.2;
    for (let k = 0; k < 9; k++) { x.beginPath(); let px = R() * S, py = R() * S; x.moveTo(px, py); for (let j = 0; j < 8; j++) { px += (R() - 0.5) * 50; py += R() * 30; x.lineTo(px, py); } x.stroke(); }
    for (let k = 0; k < 22; k++) { x.fillStyle = `rgba(120,85,50,${0.06 + R() * 0.12})`; x.fillRect(R() * S, R() * S, 20 + R() * 90, 10 + R() * 40); }
    // weathered water streaks and top/bottom grime gradients (tileable)
    for (let k = 0; k < 12; k++) { const gx = R() * S, gh = 60 + R() * 180; const g = x.createLinearGradient(0, 0, 0, gh); g.addColorStop(0, 'rgba(90,68,42,0.16)'); g.addColorStop(1, 'rgba(90,68,42,0)'); x.fillStyle = g; x.fillRect(gx, R() * S, 6 + R() * 18, gh); }
    const vg = x.createLinearGradient(0, 0, 0, S); vg.addColorStop(0, 'rgba(80,58,34,0.16)'); vg.addColorStop(0.16, 'rgba(80,58,34,0)'); vg.addColorStop(0.85, 'rgba(80,58,34,0)'); vg.addColorStop(1, 'rgba(80,58,34,0.16)'); x.fillStyle = vg; x.fillRect(0, 0, S, S);
  });
  return tex(c);
}
export function ground(base = '#cdb085', seed = 11) {
  const S = 512;
  const c = cachedCanvas(`ground:${base}:${seed}`, S, S, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, S, S);
    noiseLayer(x, S, S, 26, 46, seed, 3); const R = rng(seed);
    // soft dune ripples
    x.strokeStyle = 'rgba(255,240,210,0.09)'; x.lineWidth = 3;
    for (let k = 0; k < 14; k++) { const py = R() * S; x.beginPath(); for (let px = 0; px <= S; px += 16) { const yy = py + Math.sin(px * 0.03 + k) * 7; px ? x.lineTo(px, yy) : x.moveTo(px, yy); } x.stroke(); }
    for (let k = 0; k < 1100; k++) { const v = R(); x.fillStyle = v < 0.5 ? `rgba(110,80,50,${0.15 + R() * 0.3})` : `rgba(255,240,215,${0.1 + R() * 0.24})`; x.beginPath(); x.arc(R() * S, R() * S, 0.6 + R() * 2.6, 0, 7); x.fill(); }
  });
  return tex(c);
}
export function pavers(base = '#c8ab80', seed = 5, n = 4) {
  const S = 512;
  const c = cachedCanvas(`pavers:${base}:${seed}:${n}`, S, S, (x) => {
    x.fillStyle = '#6f5540'; x.fillRect(0, 0, S, S); const R = rng(seed), q = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const t = (R() - 0.5) * 32; x.fillStyle = `rgba(${t > 0 ? '255,240,215' : '70,50,30'},${Math.abs(t) / 115})`;
      x.fillRect(i * q + 3, j * q + 3, q - 6, q - 6);
      x.fillStyle = 'rgba(255,244,222,0.2)'; x.fillRect(i * q + 4, j * q + 4, q - 8, 2); x.fillRect(i * q + 4, j * q + 4, 2, q - 8);
      x.fillStyle = 'rgba(60,42,25,0.22)'; x.fillRect(i * q + 4, j * q + q - 6, q - 8, 2); x.fillRect(i * q + q - 6, j * q + 4, 2, q - 8);
      x.strokeStyle = 'rgba(80,58,35,0.5)'; x.lineWidth = 3; x.strokeRect(i * q + 1, j * q + 1, q - 2, q - 2);
    }
    noiseLayer(x, S, S, 20, 30, seed + 2, 2);
  });
  return tex(c);
}
export function cobble(base = '#b9a07c', seed = 21) {
  const S = 512;
  const c = cachedCanvas(`cobble:${base}:${seed}`, S, S, (x) => {
    x.fillStyle = '#6f5c45'; x.fillRect(0, 0, S, S); const R = rng(seed);
    for (let k = 0; k < 300; k++) { const px = R() * S, py = R() * S, r = 13 + R() * 16; const t = 0.82 + R() * 0.34;
      x.fillStyle = `rgb(${185 * t | 0},${160 * t | 0},${124 * t | 0})`; x.beginPath(); x.ellipse(px, py, r, r * (0.7 + R() * 0.3), R() * 3, 0, 7); x.fill();
      x.strokeStyle = 'rgba(60,45,30,0.35)'; x.lineWidth = 1.5; x.stroke();
      x.strokeStyle = 'rgba(255,235,200,0.16)'; x.lineWidth = 1; x.beginPath(); x.ellipse(px, py - 1.5, r * 0.86, r * 0.62, R() * 3, Math.PI, Math.PI * 2); x.stroke();
    }
    noiseLayer(x, S, S, 18, 26, seed, 2);
  });
  return tex(c);
}
export function crate(seed = 31) {
  const S = 256;
  const c = cachedCanvas(`crate:${seed}`, S, S, (x) => {
    x.fillStyle = '#a77b45'; x.fillRect(0, 0, S, S); const R = rng(seed);
    for (let i = 0; i < 8; i++) { const t = 0.85 + R() * 0.25; x.fillStyle = `rgb(${170 * t | 0},${124 * t | 0},${72 * t | 0})`; x.fillRect(0, i * 32 + 1, S, 30); x.fillStyle = 'rgba(40,24,10,0.25)'; x.fillRect(0, i * 32 + 30, S, 2); }
    noiseLayer(x, S, S, 22, 18, seed, 1);
    x.fillStyle = '#6e4a24'; const b = 22; x.fillRect(0, 0, S, b); x.fillRect(0, S - b, S, b); x.fillRect(0, 0, b, S); x.fillRect(S - b, 0, b, S);
    x.fillStyle = 'rgba(255,220,170,0.14)'; x.fillRect(b, b, S - 2 * b, 2); x.fillRect(b, b, 2, S - 2 * b);
    x.save(); x.translate(S / 2, S / 2); x.rotate(Math.PI / 4); x.fillRect(-S * 0.7, -b / 2, S * 1.4, b); x.restore();
    x.fillStyle = 'rgba(40,25,10,0.5)'; for (const [px, py] of [[11, 11], [S - 11, 11], [11, S - 11], [S - 11, S - 11]]) { x.beginPath(); x.arc(px, py, 3, 0, 7); x.fill(); }
    x.strokeStyle = 'rgba(30,20,10,0.6)'; x.lineWidth = 2; x.strokeRect(1, 1, S - 2, S - 2);
  });
  return tex(c);
}
export function blueDoor(seed = 41) {
  const S = 256;
  const c = cachedCanvas(`bluedoor:${seed}`, S, 512, (x) => {
    x.fillStyle = '#2e6f9c'; x.fillRect(0, 0, S, 512); const R = rng(seed);
    for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(10,30,50,0.5)'; x.fillRect(i * 43, 0, 3, 512); x.fillStyle = 'rgba(140,195,225,0.16)'; x.fillRect(i * 43 + 4, 0, 2, 512); }
    for (let k = 0; k < 180; k++) { x.fillStyle = `rgba(200,170,120,${0.08 + R() * 0.38})`; x.fillRect(R() * S, R() * 512, 2 + R() * 14, 1 + R() * 5); }
    x.fillStyle = '#1d4766'; x.fillRect(0, 60, S, 14); x.fillRect(0, 420, S, 14);
    x.fillStyle = 'rgba(10,26,40,0.35)'; x.fillRect(0, 0, S, 8); x.fillRect(0, 504, S, 8);
    noiseLayer(x, S, 512, 16, 24, seed, 2);
  });
  return tex(c, 1);
}
export function siteDecal(letter) {
  const S = 256;
  const c = cachedCanvas(`site:${letter}`, S, S, (x) => {
    x.clearRect(0, 0, S, S);
    x.font = '900 210px Impact, "Arial Black", sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = 'rgba(185,40,30,0.88)'; x.fillText(letter, S / 2, S / 2 + 10);
    x.globalCompositeOperation = 'destination-out'; const R = rng(letter.charCodeAt(0));
    for (let k = 0; k < 500; k++) { x.fillStyle = `rgba(0,0,0,${R() * 0.6})`; x.fillRect(R() * S, R() * S, 1 + R() * 4, 1 + R() * 4); }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function radial(inner = 'rgba(255,240,200,1)', outer = 'rgba(255,160,40,0)') {
  const S = 128;
  const c = cachedCanvas(`radial:${inner}:${outer}`, S, S, (x) => {
    const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, inner); g.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.6)')); g.addColorStop(1, outer);
    x.fillStyle = g; x.fillRect(0, 0, S, S);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// One-dimensional soft gradient used for baked wall/floor contact ambient occlusion strips.
export function aoStrip() {
  const c = cachedCanvas('ao-strip', 64, 8, (x) => {
    const g = x.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, 'rgba(20,14,8,0.62)'); g.addColorStop(0.28, 'rgba(20,14,8,0.28)'); g.addColorStop(1, 'rgba(20,14,8,0)');
    x.fillStyle = g; x.fillRect(0, 0, 64, 8);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping; return t;
}
// Small equirectangular sky/ground gradient for PBR ambient reflections (scene.environment).
export function envMap(top, hor, ground, sunDir) {
  const key = `env:${top}:${hor}:${ground}:${sunDir.join(',')}`;
  const c = cachedCanvas(key, 128, 64, (x, W, H) => {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, top); g.addColorStop(0.46, hor); g.addColorStop(0.52, ground); g.addColorStop(1, ground);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // soft bright sun lobe so metal and glass catch a believable highlight
    const sx = (Math.atan2(sunDir[2], sunDir[0]) / (Math.PI * 2) + 0.5) * W;
    const sy = (0.5 - Math.asin(Math.max(-1, Math.min(1, sunDir[1]))) / Math.PI) * H;
    const rg = x.createRadialGradient(sx, sy, 0, sx, sy, 22);
    rg.addColorStop(0, 'rgba(255,250,230,1)'); rg.addColorStop(0.25, 'rgba(255,235,195,0.45)'); rg.addColorStop(1, 'rgba(255,235,195,0)');
    x.fillStyle = rg; x.fillRect(0, 0, W, H);
  });
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
// Soft wave ripples for coastal maps (scene.environment adds the sky reflection on top).
export function water(base = '#2c6d8e') {
  const S = 256;
  const c = cachedCanvas(`water:${base}`, S, S, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, S, S);
    const R = rng(97);
    for (let k = 0; k < 48; k++) {
      const y = R() * S, len = 30 + R() * 90, px = R() * S;
      x.strokeStyle = R() < 0.55 ? `rgba(210,235,245,${0.06 + R() * 0.12})` : `rgba(15,50,70,${0.08 + R() * 0.14})`;
      x.lineWidth = 1 + R() * 2.5; x.beginPath();
      for (let i = 0; i <= len; i += 8) { const yy = y + Math.sin((px + i) * 0.07 + k) * 2.5; i ? x.lineTo(px + i, yy) : x.moveTo(px + i, yy); }
      x.stroke();
    }
    noiseLayer(x, S, S, 8, 14, 98, 4);
  });
  return tex(c);
}
export function muzzleStar() {
  const S = 128;
  const c = cachedCanvas('muzzle', S, S, (x) => {
    x.translate(S / 2, S / 2);
    for (let k = 0; k < 7; k++) { x.rotate((Math.PI * 2) / 7); const g = x.createLinearGradient(0, 0, 60, 0); g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(1, 'rgba(255,150,30,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(0, -7); x.lineTo(62, 0); x.lineTo(0, 7); x.fill(); }
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 30); g.addColorStop(0, 'rgba(255,255,240,1)'); g.addColorStop(1, 'rgba(255,170,60,0)'); x.fillStyle = g; x.beginPath(); x.arc(0, 0, 30, 0, 7); x.fill();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function bulletHole() {
  const S = 64;
  const c = cachedCanvas('bullethole', S, S, (x) => {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 30);
    g.addColorStop(0, 'rgba(15,10,5,1)'); g.addColorStop(0.18, 'rgba(25,18,10,0.95)'); g.addColorStop(0.3, 'rgba(70,50,30,0.6)'); g.addColorStop(1, 'rgba(90,70,40,0)');
    x.fillStyle = g; x.fillRect(0, 0, S, S);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---- extra surfaces for the map engine (grass, concrete, asphalt, snow, brick, metal, corrugated) ----
const hex = (h) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const shade = (h, k) => { const [r, g, b] = hex(h); return `rgb(${Math.max(0, Math.min(255, r * k)) | 0},${Math.max(0, Math.min(255, g * k)) | 0},${Math.max(0, Math.min(255, b * k)) | 0})`; };
export function surface(kind, base = '#888888', seed = 5) {
  const S = 512;
  const c = cachedCanvas(`surface:${kind}:${base}:${seed}`, S, S, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, S, S); const R = rng(seed);
    if (kind === 'grass') {
      noiseLayer(x, S, S, 30, 50, seed, 3);
      for (let k = 0; k < 2600; k++) { x.strokeStyle = shade(base, 0.7 + R() * 0.7); x.lineWidth = 1; const px = R() * S, py = R() * S; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (R() - 0.5) * 5, py - 3 - R() * 7); x.stroke(); }
    } else if (kind === 'concrete') {
      noiseLayer(x, S, S, 18, 34, seed, 3);
      x.strokeStyle = 'rgba(0,0,0,0.28)'; x.lineWidth = 3; x.strokeRect(1, 1, S - 2, S - 2); x.beginPath(); x.moveTo(S / 2, 0); x.lineTo(S / 2, S); x.moveTo(0, S / 2); x.lineTo(S, S / 2); x.lineWidth = 2; x.stroke();
      x.strokeStyle = 'rgba(255,255,255,0.14)'; x.lineWidth = 1; x.beginPath(); x.moveTo(S / 2 + 2, 0); x.lineTo(S / 2 + 2, S); x.moveTo(0, S / 2 + 2); x.lineTo(S, S / 2 + 2); x.stroke();
      for (let k = 0; k < 18; k++) { x.fillStyle = `rgba(0,0,0,${0.03 + R() * 0.08})`; x.fillRect(R() * S, R() * S, 20 + R() * 100, 10 + R() * 60); }
      // form-tie holes
      x.fillStyle = 'rgba(30,32,34,0.32)'; for (const [cx, cy] of [[S * 0.25, S * 0.25], [S * 0.75, S * 0.25], [S * 0.25, S * 0.75], [S * 0.75, S * 0.75]]) { x.beginPath(); x.arc(cx, cy, 3.5, 0, 7); x.fill(); }
    } else if (kind === 'asphalt') {
      noiseLayer(x, S, S, 34, 30, seed, 1);
      for (let k = 0; k < 1800; k++) { x.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.22)'; x.fillRect(R() * S, R() * S, 1 + R() * 2, 1 + R() * 2); }
      x.strokeStyle = 'rgba(0,0,0,0.38)'; x.lineWidth = 1.5; for (let k = 0; k < 5; k++) { x.beginPath(); let px = R() * S, py = R() * S; x.moveTo(px, py); for (let j = 0; j < 7; j++) { px += (R() - 0.5) * 60; py += (R() - 0.5) * 60; x.lineTo(px, py); } x.stroke(); }
    } else if (kind === 'snow') {
      noiseLayer(x, S, S, 10, 22, seed, 4);
      for (let k = 0; k < 500; k++) { x.fillStyle = `rgba(${R() < 0.5 ? '255,255,255' : '150,175,205'},${0.1 + R() * 0.25})`; x.beginPath(); x.arc(R() * S, R() * S, 1 + R() * 3, 0, 7); x.fill(); }
    } else if (kind === 'brick') {
      const bh = 32, bw = 96; x.fillStyle = '#4a3a30'; x.fillRect(0, 0, S, S);
      for (let row = 0; row < S / bh; row++) for (let col = -1; col < S / bw + 1; col++) { const px = col * bw + (row % 2 ? bw / 2 : 0), t = 0.78 + R() * 0.44;
        x.fillStyle = shade(base, t); x.fillRect(px + 2, row * bh + 2, bw - 4, bh - 4);
        x.fillStyle = 'rgba(255,230,200,0.12)'; x.fillRect(px + 2, row * bh + 2, bw - 4, 2);
        x.fillStyle = 'rgba(40,25,15,0.18)'; x.fillRect(px + 2, row * bh + bh - 4, bw - 4, 2);
      }
      noiseLayer(x, S, S, 22, 26, seed, 2);
    } else if (kind === 'metal') {
      for (let i = 0; i < 8; i++) { x.fillStyle = shade(base, 0.9 + (i % 2) * 0.12); x.fillRect(i * 64, 0, 64, S); x.fillStyle = 'rgba(0,0,0,0.35)'; x.fillRect(i * 64, 0, 4, S); x.fillStyle = 'rgba(255,255,255,0.14)'; x.fillRect(i * 64 + 4, 0, 3, S); }
      noiseLayer(x, S, S, 20, 20, seed, 2);
      for (let k = 0; k < 22; k++) { x.fillStyle = `rgba(120,70,30,${0.06 + R() * 0.12})`; x.fillRect(R() * S, R() * S, 8 + R() * 30, 20 + R() * 120); }
      // rivets along panel seams
      x.fillStyle = 'rgba(25,30,34,0.45)'; for (let i = 0; i < 8; i++) for (let y = 24; y < S; y += 64) { x.beginPath(); x.arc(i * 64 + 9, y, 2.2, 0, 7); x.fill(); }
    } else if (kind === 'grating') {
      x.fillStyle = '#23272b'; x.fillRect(0, 0, S, S);
      for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { x.fillStyle = shade(base, 0.8 + R() * 0.3); x.fillRect(i * 32 + 4, j * 32 + 4, 24, 24); x.fillStyle = 'rgba(255,255,255,0.16)'; x.fillRect(i * 32 + 4, j * 32 + 4, 24, 2); }
      noiseLayer(x, S, S, 14, 14, seed, 2);
    }
  });
  return tex(c);
}
