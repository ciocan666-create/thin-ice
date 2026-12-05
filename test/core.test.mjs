import test from 'node:test';
import assert from 'node:assert/strict';
import { fundingApr, normaliseTicker, buildSolanaMap, computeRisk, buildMarkets, evaluateAlerts, DEFAULT_RULES, WSOL_MINT, toCsv, usMarketOpen } from '../src/core.js';

const venue = { id: 'phoenix', name: 'Phoenix', fundingHours: 1 };
const ref = { id: 'hyperliquid', name: 'Hyperliquid', fundingHours: 1 };
const tk = (o) => ({ symbol: o.base, base: o.base, coin_id: o.coin, rwa_id: o.rwa ?? null, contract_type: 'perpetual', last: o.last, converted_last: { usd: String(o.last) }, index: o.index ?? o.last, index_basis_percentage: 0, funding_rate: o.f, open_interest_usd: o.oi, converted_volume: { usd: String(o.vol ?? 50000) }, bid_ask_spread: 0, trade_url: 'https://x', last_traded: 1 });

test('funding APR annualises per interval', () => {
  assert.equal(fundingApr(0.01, 8), 0.01 * 3 * 365); // Binance 8h: 0.01% -> 10.95%
  assert.ok(Math.abs(fundingApr(0.00125, 1) - 10.95) < 1e-9); // hourly base rate
  assert.equal(fundingApr(null, 1), null);
});

test('solana map: native vs bridged, wSOL special case', () => {
  const m = buildSolanaMap([
    { id: 'solana', platforms: { '': '' } },
    { id: 'dogwifcoin', platforms: { solana: 'WIF' } },
    { id: 'ethereum', platforms: {} },
    { id: 'usd-coin', platforms: { ethereum: '0x', solana: 'EPj' } },
  ]);
  assert.equal(m.solana.mint, WSOL_MINT);
  assert.equal(m.dogwifcoin.native, true);
  assert.equal(m['usd-coin'].native, false);
  assert.equal(m.ethereum, undefined);
});

test('risk score re-normalises over known components', () => {
  const r = computeRisk({ maxAbsFundingAprPct: 100, maxAbsBasisPct: 0 });
  assert.equal(r.score, 50); // funding saturated (w20), basis 0 (w20)
  assert.equal(computeRisk({}).score, null);
  const full = computeRisk({ maxAbsFundingAprPct: 200, maxAbsBasisPct: 5, oiToSpotVol: 1, thinIce: 1, top10Pct: 90, authorityLive: true });
  assert.equal(full.score, 100);
  assert.equal(full.coverage, 1);
});

test('buildMarkets: thin-ice, kPEPE multiplier, dust and suspect legs', () => {
  const solTickers = [
    normaliseTicker(tk({ base: 'WIF', coin: 'dogwifcoin', last: 0.105, f: 0.002, oi: 100000 }), venue),
    normaliseTicker(tk({ base: 'KPEPE', coin: 'pepe', last: 0.0027, f: 0.001, oi: 20000 }), venue),
    normaliseTicker(tk({ base: 'PEPE', coin: 'pepe', last: 0.0000027, f: 0.001, oi: 2, vol: 1 }), { ...venue, id: 'gmx', name: 'GMX' }), // dust
    normaliseTicker(tk({ base: 'ZZZ', coin: 'zzz', last: 1.5, f: 0.001, oi: 50000 }), venue), // 50% off spot
  ];
  const refTickers = [normaliseTicker(tk({ base: 'WIF', coin: 'dogwifcoin', last: 0.1051, f: -0.001, oi: 1e6 }), ref)];
  const spot = { dogwifcoin: { usd: 0.1, usd_24h_vol: 1e6, usd_market_cap: 1e8 }, pepe: { usd: 0.0000027, usd_24h_vol: 1e8 }, zzz: { usd: 1, usd_24h_vol: 1e6 } };
  const solMap = { dogwifcoin: { mint: 'WIFMINT', native: true } };
  const onchain = { WIFMINT: { reserveUsd: 400000, volume24hUsd: 1e6 } };
  const mints = { WIFMINT: { mintAuthority: null, freezeAuthority: null } };
  const ms = buildMarkets({ solTickers, refTickers, spot, solMap, onchain, mints });
  const wif = ms.find((m) => m.base === 'WIF');
  assert.equal(wif.thinIce, 0.25);
  assert.ok(Math.abs(wif.maxBasisPct - 5) < 1e-9);
  assert.equal(wif.authorityLive, false);
  assert.ok(Math.abs(wif.carryVsHlAprPct - (fundingApr(0.002, 1) - fundingApr(-0.001, 1))) < 1e-9);
  const pepe = ms.find((m) => m.coinId === 'pepe');
  assert.equal(pepe.legs.length, 1, 'dust leg dropped');
  assert.equal(pepe.legs[0].multiplier, 1000);
  assert.ok(Math.abs(pepe.maxBasisPct) < 1e-6);
  const z = ms.find((m) => m.base === 'ZZZ');
  assert.equal(z.maxBasisPct, null, 'suspect leg excluded from basis');
  assert.equal(z.suspectLegs.length, 1);
  assert.match(toCsv(ms).split('\n')[0], /^base,assetClass/);
});

test('alerts fire on thresholds', () => {
  const m = { key: 'k', base: 'X', oiUsd: 1e6, risk: { score: 80 }, maxAbsFundingAprPct: 10, thinIce: 0.6, carryVsHlAprPct: -40, maxAbsBasisPct: 0.1 };
  const ids = evaluateAlerts([m], DEFAULT_RULES).map((h) => h.ruleId).sort();
  assert.deepEqual(ids, ['carry', 'score', 'thin']);
  assert.equal(evaluateAlerts([m], DEFAULT_RULES, 2e6).length, 0);
});

test('US market hours', () => {
  assert.equal(usMarketOpen(new Date('2026-12-05T15:00:00Z')), false); // Saturday
  assert.equal(usMarketOpen(new Date('2026-12-07T15:00:00Z')), true); // Monday 15:00 UTC
  assert.equal(usMarketOpen(new Date('2026-12-07T21:00:00Z')), false);
});
