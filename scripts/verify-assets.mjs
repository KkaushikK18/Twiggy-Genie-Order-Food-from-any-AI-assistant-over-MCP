// Verifies every catalogue image mapping resolves to a real file, in the source
// public folder and (when built) in apps/web/dist. Exit code 1 on any failure.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dataset = (f) => JSON.parse(readFileSync(join(root, 'twiggy_genie_v1', f), 'utf8'));
const dishes = dataset('dishes.json');
const restaurants = dataset('restaurants.json');
const failures = [];
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures.push(msg);
};
const slug = (n) => n.replace(/ \((Regular|Large|Special|Combo)\)$/, '').toLowerCase().replace(/[()]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');

for (const dir of ['apps/web/public', 'apps/web/dist']) {
  const base = join(root, dir);
  if (!existsSync(base)) {
    console.log(`SKIP  ${dir} not present (run npm run build:web)`);
    continue;
  }
  const load = (f) => JSON.parse(readFileSync(join(base, f), 'utf8'));
  const dm = load('dish-images.json');
  const rm = load('restaurant-images.json');
  const cm = load('category-images.json');
  const has = (url) => existsSync(join(base, url));

  const dishMissing = dishes.filter((d) => !dm[d.id]);
  const dishNoFile = dishes.filter((d) => dm[d.id] && !has(dm[d.id]));
  const dishWrong = dishes.filter((d) => dm[d.id] && !dm[d.id].endsWith('/' + slug(d.name) + '.webp'));
  check(dishMissing.length === 0, `${dir}: ${dishes.length - dishMissing.length}/${dishes.length} dishes mapped`);
  check(dishNoFile.length === 0, `${dir}: every mapped dish image exists (${new Set(Object.values(dm)).size} unique files)`);
  check(dishWrong.length === 0, `${dir}: every dish maps to the photo of its own base dish`);

  const rMissing = restaurants.filter((r) => !rm[r.id]);
  const rNoFile = restaurants.filter((r) => rm[r.id] && (!has(rm[r.id]) || !has(rm[r.id].replace(/\.webp$/, '-card.webp'))));
  const rWrong = restaurants.filter((r) => rm[r.id] && !rm[r.id].includes('/' + r.cuisine.toLowerCase().replace(/ /g, '-') + '-'));
  check(rMissing.length === 0, `${dir}: ${restaurants.length - rMissing.length}/${restaurants.length} restaurants mapped`);
  check(rNoFile.length === 0, `${dir}: every cover exists in banner and card sizes`);
  check(rWrong.length === 0, `${dir}: every cover matches its restaurant cuisine`);

  const cuisines = [...new Set(restaurants.map((r) => r.cuisine))].sort();
  check(JSON.stringify(Object.keys(cm).sort()) === JSON.stringify(cuisines), `${dir}: category keys equal the 8 catalogue cuisines`);
  check(Object.values(cm).every(has), `${dir}: every category thumbnail exists`);

  for (const f of ['images/mascot/genie-128.webp', 'images/mascot/genie-256.webp', 'images/mascot/genie-512.webp', 'images/dishes/veg-thali-coastal.webp'])
    check(has(f), `${dir}: ${f}`);
  if (dir.endsWith('dist')) {
    const assets = readdirSync(join(base, 'assets'));
    check(assets.some((a) => a.endsWith('.js')) && assets.some((a) => a.endsWith('.css')), `${dir}: JS and CSS bundles`);
    check(assets.some((a) => /plus-jakarta/i.test(a)) && assets.some((a) => /dm-sans/i.test(a)), `${dir}: fonts bundled locally`);
  }
}
if (failures.length) {
  console.error(`\n${failures.length} asset check(s) failed`);
  process.exit(1);
}
console.log('\nAll asset checks passed');
