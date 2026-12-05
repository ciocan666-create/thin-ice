#!/usr/bin/env node
// Headless Thin Ice scan: prints the riskiest Solana perp markets and any alert hits.
// Usage: node scan.mjs [--top 15] [--json out.json] [--holders 5] [--min-oi 10000]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { makeClient, loadSnapshot, evaluateAlerts, DEFAULT_RULES, fmtUsd, fmtPct, riskLabel, ATTRIBUTION } from './src/core.js';

if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
const arg = (name, def) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : def; };
const top = Number(arg('top', 15));
const minOi = Number(arg('min-oi', 10000));

const client = makeClient({
  plan: process.env.COINGECKO_PLAN || (process.env.COINGECKO_API_KEY ? 'demo' : 'public'),
  key: process.env.COINGECKO_API_KEY || '',
  rpcUrl: process.env.SOLANA_RPC_URL || undefined,
  log: (s) => console.error('  ' + s),
});
console.error(`Thin Ice scan (${client.plan} CoinGecko access)…`);
const snap = await loadSnapshot(client, { holdersFor: Number(arg('holders', 3)), onProgress: (s) => console.error('· ' + s) });

const rows = snap.markets.filter((m) => m.oiUsd >= minOi).slice(0, top);
const pad = (s, n) => String(s).padEnd(n).slice(0, n);
console.log(`\n${snap.at}  ${snap.markets.length} underlyings on ${snap.venues.filter((v) => !v.ref).map((v) => v.name).join(', ')}  (${snap.calls} API calls, ${(snap.ms / 1000).toFixed(1)}s)\n`);
console.log(pad('BASE', 10) + pad('SCORE', 14) + pad('OI', 10) + pad('FUND APR', 10) + pad('BASIS', 9) + pad('THIN-ICE', 9) + pad('vs HL', 9) + 'FLAGS');
for (const m of rows) {
  console.log(
    pad(m.base, 10) + pad(`${m.risk.score ?? '—'} ${riskLabel(m.risk.score)}`, 14) + pad(fmtUsd(m.oiUsd), 10) +
    pad(fmtPct(m.fundingAprPct, 1), 10) + pad(fmtPct(m.maxBasisPct, 2), 9) +
    pad(m.thinIce === null ? '—' : m.thinIce.toFixed(2), 9) + pad(fmtPct(m.carryVsHlAprPct, 1), 9) + (m.flags[0] || ''),
  );
}
const hits = evaluateAlerts(snap.markets, DEFAULT_RULES, minOi);
console.log(`\nAlerts (${hits.length}):`);
for (const h of hits.slice(0, 30)) console.log(`  ⚠ ${h.base}: ${h.label} ${h.threshold} (now ${typeof h.value === 'number' ? h.value.toFixed(2) : h.value})`);
if (snap.errors.length) console.log(`\nWarnings: ${snap.errors.join('; ')}`);
console.log(`\n${ATTRIBUTION} · Solana RPC for mint accounts · not financial advice`);
const out = arg('json');
if (out) { const { raw, ...rest } = snap; writeFileSync(out, JSON.stringify(rest, null, 2)); console.error(`wrote ${out}`); }
