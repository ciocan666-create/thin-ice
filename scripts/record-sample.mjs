// Records a real snapshot to assets/sample-snapshot.json, used only as a clearly labelled fallback
// when the live API is rate-limited. Run: node scripts/record-sample.mjs
import { writeFileSync } from 'node:fs';
import { makeClient, loadSnapshot } from '../src/core.js';
const client = makeClient({ plan: process.env.COINGECKO_PLAN || 'public', key: process.env.COINGECKO_API_KEY || '' });
const snap = await loadSnapshot(client, { holdersFor: 8, onProgress: (s) => console.error('· ' + s) });
const used = new Set(snap.raw.solTickers.map((t) => t.coinId).filter(Boolean));
const solMap = Object.fromEntries(Object.entries(snap.raw.solMap).filter(([k]) => used.has(k)));
const keyOf = (t) => t.coinId || (t.rwaId ? 'rwa:' + t.rwaId : 'sym:' + t.base);
const keys = new Set(snap.raw.solTickers.map(keyOf));
const refTickers = snap.raw.refTickers.filter((t) => keys.has(keyOf(t)));
const out = { ...snap, raw: { ...snap.raw, solMap, refTickers }, recorded: true };
writeFileSync('assets/sample-snapshot.json', JSON.stringify(out));
console.error(`saved ${snap.markets.length} markets at ${snap.at}`);
