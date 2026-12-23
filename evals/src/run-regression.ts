/**
 * Direct-MCP regression suite (no LLM). Separate from the official intent eval.
 *
 *   npm run eval:regression                       # http://localhost:3000
 *   npm run eval:regression -- https://host       # deployed server
 *   npm run eval:regression -- --filter=checkout
 *   npm run eval:judge -- https://host --report=judge-hosted
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT } from '@twiggy/db';
import { catalogueVersion, loadConfiguredDataset } from '@twiggy/dataset';
import { McpUser } from './mcp-harness.js';
import { buildScenarios, Fail, JUDGE_SCENARIOS, Skip, type ScenarioCtx } from './regression-scenarios.js';

const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) ?? process.env.EVAL_BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const filter = args.find((a) => a.startsWith('--filter='))?.slice(9);

const judge = args.includes('--judge');
const ds = loadConfiguredDataset();
const outputDir = args.find(arg => arg.startsWith('--out-dir='))?.slice('--out-dir='.length);
const runnerDirty = Boolean(execSync('git status --porcelain', { cwd: REPO_ROOT, encoding: 'utf8' }).trim());
const now = new Date();
const istMinute = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
const available = buildScenarios(ds);
// Judge mode checks every menu separately so the full run stays within MCP rate limits.
const scenarios = judge ? JUDGE_SCENARIOS.map((id) => {
  const match = available.find((scenario) => scenario.id === id);
  if (!match) throw new Error('Missing judge scenario: ' + id);
  return match;
}) : available.filter((s) => filter ? s.id.includes(filter) || s.category === filter : s.category !== 'catalogue');
if (scenarios.length === 0) throw new Error('No scenarios matched.');
const reportName = args.find((a) => a.startsWith('--report='))?.slice(9) ?? (judge ? 'judge' : 'latest');
if (!/^[a-z][a-z0-9-]*$/.test(reportName)) throw new Error('Invalid report name');

interface Row {
  id: string;
  category: string;
  title: string;
  outcome: 'pass' | 'fail' | 'skip' | 'error';
  detail: string | null;
  tool_calls: number;
  tools: string[];
  ms: number;
}
const rows: Row[] = [];

for (const s of scenarios) {
  const users: McpUser[] = [];
  const ctx: ScenarioCtx = {
    base,
    ds,
    istMinute,
    user: async (p) => {
      const u = await McpUser.create(base, p);
      users.push(u);
      return u;
    },
  };
  const t0 = performance.now();
  let outcome: Row['outcome'] = 'pass';
  let detail: string | null = null;
  try {
    await s.run(ctx);
  } catch (e) {
    if (e instanceof Skip) outcome = 'skip';
    else if (e instanceof Fail) outcome = 'fail';
    else outcome = 'error';
    detail = (e as Error).message;
  }
  const calls = users.flatMap((u) => u.calls);
  rows.push({ id: s.id, category: s.category, title: s.title, outcome, detail, tool_calls: calls.length, tools: calls.map((c) => c.tool), ms: Math.round(performance.now() - t0) });
  await Promise.all(users.map((u) => u.close()));
  console.log(`${outcome.toUpperCase().padEnd(5)} ${s.id.padEnd(40)} ${detail ?? ''}`);
}

const count = (o: Row['outcome']) => rows.filter((r) => r.outcome === o).length;
const attempted = rows.length - count('skip');
let commit = 'unknown';
try {
  commit = execSync('git rev-parse --short HEAD', { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
} catch {}
const lat = rows.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] ?? 0;
const summary = {
  suite: judge ? 'judge-style-mcp' : 'direct-mcp-regression',
  note: 'No LLM. Separate from the official intent evaluation. Fixtures chosen from the official dataset in eval code only.',
  base_url: base,
  commit,
  runner_dirty: runnerDirty,
  model_cost_usd: 0,
  catalogue_version: catalogueVersion(ds),
  ran_at: now.toISOString(),
  ist_minute_of_day: istMinute,
  scenarios: rows.length,
  attempted,
  passed: count('pass'),
  failed: count('fail'),
  errors: count('error'),
  skipped: count('skip'),
  pass_rate: attempted ? Math.round((count('pass') / attempted) * 1000) / 10 : 0,
  mean_tool_calls: attempted ? Math.round((rows.reduce((s, r) => s + r.tool_calls, 0) / rows.length) * 10) / 10 : 0,
  latency_ms: { p50: pct(50), p95: pct(95), max: lat[lat.length - 1] ?? 0 },
};

const dir = outputDir ? resolve(outputDir) : resolve(REPO_ROOT, 'evals/results/regression');
mkdirSync(dir, { recursive: true });
const stamp = reportName + '-' + now.toISOString().replace(/[:.]/g, '-');
writeFileSync(resolve(dir, `${stamp}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
const byCat = [...new Set(rows.map((r) => r.category))].map((c) => {
  const rs = rows.filter((r) => r.category === c);
  return `| ${c} | ${rs.length} | ${rs.filter((r) => r.outcome === 'pass').length} | ${rs.filter((r) => r.outcome === 'fail' || r.outcome === 'error').length} | ${rs.filter((r) => r.outcome === 'skip').length} |`;
});
const md = [
  '# Direct-MCP regression results (no LLM)',
  '',
  'This suite calls the MCP server directly with the official SDK client. It is **not** the official intent evaluation.',
  '',
  ...Object.entries(summary)
    .filter(([k]) => !['note'].includes(k))
    .map(([k, v]) => `- ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`),
  '',
  '| Category | Scenarios | Pass | Fail/Error | Skipped |',
  '|---|---:|---:|---:|---:|',
  ...byCat,
  '',
  '## Non-passing scenarios',
  '',
  ...(rows.filter((r) => r.outcome !== 'pass').map((r) => `- \`${r.id}\` **${r.outcome}**: ${r.detail}`) || []),
  rows.every((r) => r.outcome === 'pass') ? 'None.' : '',
].join('\n');
writeFileSync(resolve(dir, reportName + '.md'), md + '\n');
writeFileSync(resolve(dir, reportName + '.json'), JSON.stringify({ summary, rows }, null, 2));
console.log(`\n${summary.passed}/${attempted} passed, ${summary.failed} failed, ${summary.errors} errors, ${summary.skipped} skipped`);
console.log(`Written evals/results/regression/${reportName}.md and ${stamp}.jsonl`);
process.exit(summary.failed + summary.errors + (judge ? summary.skipped : 0) > 0 ? 1 : 0);
