#!/usr/bin/env node
// Mesh map (.json + .bin from map2json.js) -> playable map for this game.
//
//   node tools/bin2map.mjs dust2.json --id dust2_bin --install
//       bakes a playable map (maps/dust2_bin.json + 0.25 m public/mapmesh/<id>.col) and installs the mesh in public/mapmesh/
//   node tools/bin2map.mjs dust2.json --id dust2_cs --attach maps/dust2_cs.json --offset 50,3.2,101 --install
//       keeps an existing hand-made map (its physics grid) and only gives it the real mesh as its look
//   node tools/bin2map.mjs maps-mesh/dust2_cs.json --id dust2_cs --frame -50,-101,-3.2,165,176 --gameplay maps/dust2_cs.json --install
//       re-bakes both grids in a fixed frame while preserving existing spawns/sites/routes
//
// options:  --bin <file.bin>   (default: the .bin next to the json)   --scale <n>  (default: auto; 39.37 when the file is 0.0254x too small)
//           --frame GX0,GZ0,YB,W,H   --gameplay <def.json>  (copy spawn/site/buy/route/hold/callout fields)
//           --name "Title"     --out <file.json>   --install   (copy the mesh to public/mapmesh/, split in <=20 MB parts)
//           --pack [file]      write ONE self-contained .bin (manifest embedded; the editor then needs only that file)
// Then import the map JSON in /map-editor.html (⬆ JSON) and press save, or let the server load maps-custom.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { bakeMesh, guessScale, readManifest } = await import('../shared/meshbake.js');
const { slimManifest, packContainer, PART_SIZE } = await import('../shared/meshfile.js');
const { buildMap } = await import('../shared/maps.js');
const { autoGameplay, validateMap } = await import('../shared/mapkit.js');

const args = process.argv.slice(2), opt = {}; let input = null;
for (let i = 0; i < args.length; i++) { const a = args[i]; if (a.startsWith('--')) { const k = a.slice(2); opt[k] = ['install'].includes(k) ? true : k === 'pack' && (i + 1 >= args.length || args[i + 1].startsWith('--')) ? true : args[++i]; } else input = a; }
if (!input) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 14).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(1); }
const manifest = JSON.parse(fs.readFileSync(input, 'utf8')); readManifest(manifest);
const binPath = opt.bin || path.join(path.dirname(input), manifest.bin || path.basename(input).replace(/\.json$/i, '.bin'));
if (!fs.existsSync(binPath)) { console.error('bin file not found:', binPath); process.exit(1); }
const id = (opt.id || path.basename(binPath).replace(/\.bin$/i, '')).toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 32);
const scale = opt.scale ? parseFloat(opt.scale) : guessScale(manifest);
const frame = opt.frame ? (() => { const [GX0, GZ0, YB, W, H] = opt.frame.split(',').map(Number); if (![GX0, GZ0, YB, W, H].every(Number.isFinite)) throw new Error('bad --frame'); return { GX0, GZ0, YB, W, H }; })() : undefined;
const saveFine = (fine) => {
  if (!fine) return;
  const dir = path.join(root, 'public', 'mapmesh'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.col'), fine);
  const mm = path.join(root, 'maps-mesh'); if (fs.existsSync(mm)) fs.writeFileSync(path.join(mm, id + '.col'), fine);
  console.log(`fine collision written: public/mapmesh/${id}.col (${Math.round(fine.length / 1024)} KB)`);
};
const install = () => {   // static layout, served by the Node server AND by Cloudflare (assets): public/mapmesh/<id>.json + <id>.bin[.n] + <id>.col
  const dir = path.join(root, 'public', 'mapmesh'); fs.mkdirSync(dir, { recursive: true });
  const data = fs.readFileSync(binPath), slim = slimManifest(manifest, data.length);
  for (const f of fs.readdirSync(dir)) if (f === id + '.json' || f === id + '.bin' || f.startsWith(id + '.bin.')) fs.rmSync(path.join(dir, f));
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(slim));
  if (slim.parts === 1) fs.writeFileSync(path.join(dir, id + '.bin'), data); else for (let i = 0; i < slim.parts; i++) fs.writeFileSync(path.join(dir, id + '.bin.' + i), data.subarray(i * PART_SIZE, Math.min(data.length, (i + 1) * PART_SIZE)));
  console.log(`mesh installed: public/mapmesh/${id}.json + ${slim.parts} part(s)  ->  served at /mapmesh/${id}`);
};
if (opt.pack) { // one self-contained .bin (manifest embedded): the editor needs only this file
  const data = fs.readFileSync(binPath), out = opt.pack === true ? path.join(path.dirname(binPath), id + '.packed.bin') : opt.pack;
  fs.writeFileSync(out, packContainer(manifest, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))); console.log('single-file bin written:', out); process.exit(0);
}

if (opt.attach) { // existing map: only add the mesh reference
  const def = JSON.parse(fs.readFileSync(opt.attach, 'utf8')); const [ox, oy, oz] = (opt.offset || '0,0,0').split(',').map(Number);
  def.mesh = { url: '/mapmesh/' + id, scale, ox, oy, oz }; fs.writeFileSync(opt.attach, JSON.stringify(def));
  console.log('attached mesh to', opt.attach, JSON.stringify(def.mesh)); if (opt.install) install(); process.exit(0);
}

const b = fs.readFileSync(binPath), bin = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
let last = ''; const t0 = Date.now();
const { def, fine, log, stats } = await bakeMesh(manifest, bin, { id, name: opt.name, scale, meshUrl: '/mapmesh/' + id, frame, onProgress: (l) => { if (l !== last) { last = l; process.stdout.write(`  ${l}…\n`); } } });
const mm = buildMap(def); autoGameplay(mm, true); for (const k of ['routes', 'holds', 'buy', 'callouts']) if (mm.def[k]) def[k] = mm.def[k];
if (opt.gameplay) { const gp = JSON.parse(fs.readFileSync(opt.gameplay, 'utf8')); for (const k of ['spawns', 'yaw', 'sites', 'buy', 'routes', 'holds', 'callouts']) if (gp[k]) def[k] = gp[k]; }
console.log(log.join('\n')); console.log(`baked in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
for (const r of validateMap(buildMap(def))) console.log(' ', r.level.padEnd(5), r.msg);
const out = opt.out || path.join(root, 'maps', id + '.json'); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, JSON.stringify(def));
console.log('map written:', path.relative(root, out), `(${Math.round(JSON.stringify(def).length / 1024)} KB)`);
saveFine(fine); if (opt.install) install();