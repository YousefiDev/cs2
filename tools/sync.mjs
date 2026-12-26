// Cross-platform `npm run sync`: copy shared/*.js -> public/shared/ and check byte equality.
import fs from 'fs';
import path from 'path';
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const src = path.join(root, 'shared'), dst = path.join(root, 'public', 'shared');
fs.mkdirSync(dst, { recursive: true });
let n = 0;
for (const f of fs.readdirSync(src)) {
  if (!f.endsWith('.js')) continue;
  const a = fs.readFileSync(path.join(src, f)), b = path.join(dst, f);
  if (!fs.existsSync(b) || !a.equals(fs.readFileSync(b))) fs.writeFileSync(b, a);
  n++;
}
// Remove stale shared files left over from deleted generators.
for (const f of fs.readdirSync(dst)) if (f.endsWith('.js') && !fs.existsSync(path.join(src, f))) fs.unlinkSync(path.join(dst, f));
console.log(`synced ${n} shared JS files to public/shared/`);
