import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@twiggy/db';
import { loadConfiguredDataset, loadOfficialIntents, officialDatasetDir, reportToMarkdown, validateDataset } from '../src/index.js';

const ds = loadConfiguredDataset();
const report = validateDataset(ds);

let intentsLine = '';
try {
  const intents = loadOfficialIntents(officialDatasetDir());
  intentsLine = `Official intents: ${intents.length} parsed`;
} catch (e) {
  intentsLine = `Official intents: not loaded (${(e as Error).message})`;
}

const outDir = resolve(REPO_ROOT, 'data/reports');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, `${ds.source}-verification-report.json`), JSON.stringify({ ...report, files: ds.files }, null, 2));
writeFileSync(resolve(outDir, `${ds.source}-verification-report.md`), reportToMarkdown(report) + `\n${intentsLine}\n`);

console.log(`Dataset source: ${ds.source}`);
console.log(`Catalogue version: ${report.catalogueVersion}`);
console.log(`Restaurants: ${report.counts.restaurants}, dishes: ${report.counts.dishes}, cities: ${Object.keys(report.counts.cities).length}`);
console.log(intentsLine);
console.log(`Errors: ${report.errors.length}, warnings: ${report.warnings.length}`);
for (const e of report.errors.slice(0, 30)) console.log(`  ERROR ${e.code}: ${e.message}`);
for (const w of report.warnings.slice(0, 10)) console.log(`  warn  ${w.code}: ${w.message}`);
console.log(`Report written to data/reports/${ds.source}-verification-report.{json,md}`);
process.exit(report.ok ? 0 : 1);
