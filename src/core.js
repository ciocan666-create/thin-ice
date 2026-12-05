// Thin Ice core: data loading + risk math. Runs unchanged in the browser and in Node 18+.
// Every number shown in the UI is produced here, so it can be unit-tested and audited.

export const SOLANA_VENUES = [
  // fundingHours = how often the venue charges funding. CoinGecko reports the rate per interval, in percent.
  // Checked 5 Dec 2026: each venue's resting rate in CoinGecko equals its documented base rate per hour
  // (0.01% per 8h -> 0.00125%/h, shown as 0.001; GMX 10%/yr -> 0.001142%/h).
  { id: 'phoenix', name: 'Phoenix', fundingHours: 1, intervalSource: 'docs: 8h rate settled hourly; CoinGecko value = hourly payment' },
  { id: 'pacifica', name: 'Pacifica', fundingHours: 1, intervalSource: 'hourly funding' },
  { id: 'gmx-perpetuals-v2-solana', name: 'GMTrade (GMX V2 Solana)', fundingHours: 1, intervalSource: 'per hour (0.001142% = 10%/yr base)' },
  { id: 'bulk', name: 'BULK', fundingHours: 1, intervalSource: 'hourly funding' },
];

export const REF_VENUES = [
  { id: 'hyperliquid', name: 'Hyperliquid', fundingHours: 1, intervalSource: 'venue docs: hourly' },
  { id: 'binance_futures', name: 'Binance Futures', fundingHours: 8, intervalSource: 'default 8h (some symbols use 4h)' },
];

export const MIN_LEG_USD = 1000;
export const SUSPECT_BASIS_PCT = 15;
export const NATIVE_SUPPLY_SHARE = 0.5;
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';
export const DEFAULT_RPC = 'https://solana-rpc.publicnode.com';
export const ATTRIBUTION = 'Data by CoinGecko API';

// Weights of the risk score. Missing inputs are dropped and the score is re-normalised over what is known.
export const WEIGHTS = { funding: 20, basis: 20, crowding: 15, thinIce: 25, concentration: 10, authority: 10 };
// Value at which each component saturates (counts as 100% risky).
export const CAPS = { fundingAprPct: 100, basisPct: 2, oiToSpotVol: 0.5, thinIce: 0.25 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const clamp01 = (x) => Math.max(0, Math.min(1, x));

// ---------- HTTP client ----------
export function makeClient({ plan = 'public', key = '', rpcUrl = DEFAULT_RPC, fetchImpl, log = () => {} } = {}) {
  const f = fetchImpl || globalThis.fetch.bind(globalThis);
  let base, onchainBase, keyParam;
  if (plan === 'pro' && key) {
    base = 'https://pro-api.coingecko.com/api/v3'; onchainBase = base + '/onchain'; keyParam = ['x_cg_pro_api_key', key];
  } else if (plan === 'demo' && key) {
    base = 'https://api.coingecko.com/api/v3'; onchainBase = base + '/onchain'; keyParam = ['x_cg_demo_api_key', key];
  } else {
    plan = 'public';
    // Keyless mode: CoinGecko public REST + GeckoTerminal (CoinGecko's public onchain API, same data as /onchain).
    base = 'https://api.coingecko.com/api/v3'; onchainBase = 'https://api.geckoterminal.com/api/v2'; keyParam = null;
  }
  const spacing = plan === 'public' ? 1500 : 150;
  let last = 0;
  let calls = 0;

  async function getJson(url, label) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const wait = last + spacing - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      calls++;
      let res;
      try {
        res = await f(url, { headers: { accept: 'application/json' } });
      } catch (e) {
        // In browsers a 429 from the keyless API arrives without CORS headers and surfaces as a network error.
        const backoff = (plan === 'public' ? 12000 : 2000) * (attempt + 1);
        log(`${label}: network/rate-limit error, retrying in ${backoff / 1000}s`);
        await sleep(backoff);
        continue;
      }
      if (res.status === 429 || res.status >= 500) {
        const backoff = 8000 * (attempt + 1);
        log(`${label}: HTTP ${res.status}, retrying in ${backoff / 1000}s`);
        await sleep(backoff);
        continue;
      }
      if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`);
      return res.json();
    }
    throw new Error(`${label}: gave up after retries (rate limit?)`);
  }
  const withKey = (u) => {
    if (!keyParam) return u;
    const url = new URL(u);
    url.searchParams.set(keyParam[0], keyParam[1]);
    return url.toString();
  };
  return {
    plan,
    get calls() { return calls; },
    cg: (path, label = path) => getJson(withKey(base + path), label),
    onchain: (path, label = path) => getJson(withKey(onchainBase + path), label),
    rpc: async (method, params) => {
      const res = await f(rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await res.json();
      if (j.error) throw new Error(`RPC ${method}: ${j.error.message}`);
      return j.result;
    },
  };
}

// ---------- normalisation ----------
export function fundingApr(fundingPct, fundingHours) {
  if (fundingPct === null || !fundingHours) return null;
  return fundingPct * (24 / fundingHours) * 365;
}

export function normaliseTicker(t, venue, fundingHoursOverride) {
  const fundingHours = fundingHoursOverride || venue.fundingHours;
  const fundingPct = num(t.funding_rate);
  const last = num(t.converted_last?.usd) ?? num(t.last);
  return {
    venueId: venue.id,
    venue: venue.name,
    symbol: t.symbol,
    base: String(t.base || '').replace(/\.US$/, '').toUpperCase(),
    coinId: t.coin_id || null,
    rwaId: t.rwa_id || null,
    last,
    index: num(t.index),
    venueBasisPct: num(t.index_basis_percentage),
    fundingPct,
    fundingHours,
    fundingAprPct: fundingApr(fundingPct, fundingHours),
    oiUsd: num(t.open_interest_usd) ?? 0,
    vol24hUsd: num(t.converted_volume?.usd) ?? 0,
    spreadPct: num(t.bid_ask_spread),
    tradeUrl: t.trade_url || null,
    lastTraded: num(t.last_traded),
  };
}

// The rounding step of CoinGecko's funding_rate field (3 decimals) expressed as APR, so the UI can show the uncertainty.
export function fundingResolutionApr(fundingHours) {
  return fundingApr(0.0005, fundingHours);
}

// ---------- platform map ----------
// coins/list?include_platform=true -> { coinId: { solanaMint, nativeSolana } }
export function buildSolanaMap(coinsList) {
  const map = {};
  for (const c of coinsList || []) {
    const plats = Object.entries(c.platforms || {}).filter(([k, v]) => k && v);
    const sol = plats.find(([k]) => k === 'solana');
    if (c.id === 'solana') { map[c.id] = { mint: WSOL_MINT, native: true }; continue; }
    if (!sol) continue;
    // native is provisional here; loadSnapshot upgrades it with the onchain supply-share test.
    map[c.id] = { mint: sol[1], native: plats.length === 1, platforms: plats.length };
  }
  return map;
}

// ---------- risk math ----------
export function computeRisk(m) {
  const parts = {};
  if (m.maxAbsFundingAprPct !== null && m.maxAbsFundingAprPct !== undefined)
    parts.funding = clamp01(m.maxAbsFundingAprPct / CAPS.fundingAprPct);
  if (m.maxAbsBasisPct !== null && m.maxAbsBasisPct !== undefined)
    parts.basis = clamp01(m.maxAbsBasisPct / CAPS.basisPct);
  if (m.oiToSpotVol !== null && m.oiToSpotVol !== undefined)
    parts.crowding = clamp01(m.oiToSpotVol / CAPS.oiToSpotVol);
  if (m.thinIce !== null && m.thinIce !== undefined)
    parts.thinIce = clamp01(m.thinIce / CAPS.thinIce);
  if (m.top10Pct !== null && m.top10Pct !== undefined)
    parts.concentration = clamp01((m.top10Pct - 30) / 50);
  if (m.authorityLive !== null && m.authorityLive !== undefined)
    parts.authority = m.authorityLive ? 1 : 0;
  let wsum = 0, acc = 0;
  for (const [k, v] of Object.entries(parts)) { wsum += WEIGHTS[k]; acc += WEIGHTS[k] * v; }
  const score = wsum ? Math.round((acc / wsum) * 100) : null;
  const coverage = wsum / Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
  return { score, parts, coverage };
}

export function riskLabel(score) {
  if (score === null) return 'n/a';
  if (score >= 60) return 'thin ice';
  if (score >= 35) return 'watch';
  return 'solid';
}

// Group tickers by underlying and compute cross-venue + onchain metrics.
export function buildMarkets({ solTickers, refTickers, spot, solMap, onchain, mints, holders = {} }) {
  const byBase = new Map();
  const keyOf = (t) => t.coinId || (t.rwaId ? 'rwa:' + t.rwaId : 'sym:' + t.base);
  for (const t of solTickers) {
    const k = keyOf(t);
    if (!byBase.has(k)) byBase.set(k, { key: k, base: t.base, coinId: t.coinId, rwaId: t.rwaId, legs: [] });
    byBase.get(k).legs.push(t);
  }
  const refBy = {};
  for (const t of refTickers) {
    // Only USDT/USDC/USD-quoted perps, largest OI per venue+underlying.
    const k = keyOf(t) + '|' + t.venueId;
    if (!refBy[k] || t.oiUsd > refBy[k].oiUsd) refBy[k] = t;
  }
  const out = [];
  for (const g of byBase.values()) {
    const sp = g.coinId ? spot[g.coinId] : null;
    const spotUsd = sp ? num(sp.usd) : null;
    for (const l of g.legs) {
      const ref = spotUsd ?? l.index;
      l.multiplier = 1;
      if (ref && l.last) {
        // kPEPE / 1000BONK style contracts quote 1,000 (or 1,000,000) units.
        for (const k of [1e3, 1e6]) { const r = l.last / ref / k; if (r > 0.8 && r < 1.25) l.multiplier = k; }
      }
      l.basisPct = ref && l.last ? ((l.last / l.multiplier - ref) / ref) * 100 : null;
      l.basisRef = spotUsd ? 'CoinGecko spot' : (l.index ? 'venue index' : null);
      // A gap this large is almost always a mapping or stale-price problem, not a tradable basis: keep it out of the score.
      l.suspect = l.basisPct !== null && Math.abs(l.basisPct) > SUSPECT_BASIS_PCT;
    }
    // Dust legs (e.g. a $2 GMX pool) give meaningless prices and funding: ignore legs under MIN_LEG_USD of OI and volume.
    const live = g.legs.filter((l) => (l.oiUsd || 0) + (l.vol24hUsd || 0) >= MIN_LEG_USD);
    const legs = live.length ? live : g.legs;
    const oiUsd = legs.reduce((a, l) => a + (l.oiUsd || 0), 0);
    const vol24hUsd = legs.reduce((a, l) => a + (l.vol24hUsd || 0), 0);
    const fundings = legs.map((l) => l.fundingAprPct).filter((x) => x !== null);
    const basises = legs.filter((l) => !l.suspect).map((l) => l.basisPct).filter((x) => x !== null);
    const maxBy = (arr) => (arr.length ? arr.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) : null);
    const sm = g.coinId ? solMap[g.coinId] : null;
    const oc = sm ? onchain[sm.mint] : null;
    const mint = sm ? mints[sm.mint] : null;
    const hl = refBy[g.key + '|hyperliquid'] || null;
    const bn = refBy[g.key + '|binance_futures'] || null;
    const oiWeightedFunding = oiUsd
      ? legs.reduce((a, l) => a + (l.fundingAprPct ?? 0) * (l.oiUsd || 0), 0) / oiUsd
      : (fundings.length ? fundings.reduce((a, b) => a + b, 0) / fundings.length : null);
    const spotVol = sp ? num(sp.usd_24h_vol) : null;
    const reserve = oc ? num(oc.reserveUsd) : null;
    const m = {
      key: g.key,
      base: g.base,
      coinId: g.coinId,
      rwaId: g.rwaId,
      assetClass: g.rwaId ? 'RWA' : (g.coinId ? 'crypto' : 'other'),
      legs,
      venues: legs.map((l) => l.venue),
      suspectLegs: legs.filter((l) => l.suspect).map((l) => `${l.venue} ${l.symbol}`),
      oiUsd,
      vol24hUsd,
      spotUsd,
      spotVol24hUsd: spotVol,
      marketCapUsd: sp ? num(sp.usd_market_cap) : null,
      fundingAprPct: oiWeightedFunding,
      maxAbsFundingAprPct: fundings.length ? Math.max(...fundings.map(Math.abs)) : null,
      fundingSpreadAprPct: fundings.length > 1 ? Math.max(...fundings) - Math.min(...fundings) : null,
      maxBasisPct: maxBy(basises),
      maxAbsBasisPct: basises.length ? Math.max(...basises.map(Math.abs)) : null,
      oiToSpotVol: spotVol ? oiUsd / spotVol : null,
      solanaMint: sm ? sm.mint : null,
      solanaNative: sm ? sm.native : false,
      solanaSupplyShare: sm && sm.supplyShare !== undefined ? sm.supplyShare : null,
      onchainReserveUsd: sm && sm.native ? reserve : null,
      onchainVol24hUsd: sm && sm.native && oc ? num(oc.volume24hUsd) : null,
      thinIce: sm && sm.native && reserve ? oiUsd / reserve : null,
      mintAuthority: mint ? mint.mintAuthority : undefined,
      freezeAuthority: mint ? mint.freezeAuthority : undefined,
      authorityLive: sm && sm.native && mint && g.coinId !== 'solana' ? Boolean(mint.mintAuthority || mint.freezeAuthority) : null,
      top10Pct: sm && holders[sm.mint] ? holders[sm.mint].top10Pct : null,
      holdersCount: sm && holders[sm.mint] ? holders[sm.mint].count : null,
      hl: hl ? { fundingAprPct: hl.fundingAprPct, last: hl.last, oiUsd: hl.oiUsd, tradeUrl: hl.tradeUrl } : null,
      bn: bn ? { fundingAprPct: bn.fundingAprPct, last: bn.last, oiUsd: bn.oiUsd, tradeUrl: bn.tradeUrl } : null,
    };
    m.carryVsHlAprPct = hl && m.fundingAprPct !== null && hl.fundingAprPct !== null ? m.fundingAprPct - hl.fundingAprPct : null;
    m.carryVsBnAprPct = bn && m.fundingAprPct !== null && bn.fundingAprPct !== null ? m.fundingAprPct - bn.fundingAprPct : null;
    m.risk = computeRisk(m);
    m.flags = flagsFor(m);
    out.push(m);
  }
  out.sort((a, b) => (b.risk.score ?? -1) - (a.risk.score ?? -1) || b.oiUsd - a.oiUsd);
  return out;
}

// US cash-equity session (approx., ignores holidays): Mon–Fri 13:30–20:00 UTC.
export function usMarketOpen(d = new Date()) {
  const day = d.getUTCDay();
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return day >= 1 && day <= 5 && mins >= 810 && mins < 1200;
}

export function flagsFor(m, now = new Date()) {
  const f = [];
  if (m.assetClass === 'RWA' && !usMarketOpen(now)) f.push('underlying market closed: perp trades without a live reference price');
  if (m.thinIce !== null && m.thinIce >= CAPS.thinIce) f.push(`Solana-venue OI is ${(m.thinIce * 100).toFixed(0)}% of all onchain Solana liquidity`);
  if (m.maxAbsFundingAprPct !== null && m.maxAbsFundingAprPct >= 50) f.push(`funding at ${m.maxAbsFundingAprPct.toFixed(0)}% APR on one venue`);
  if (m.maxAbsBasisPct !== null && m.maxAbsBasisPct >= 1) f.push(`perp price ${m.maxBasisPct > 0 ? 'above' : 'below'} reference by ${Math.abs(m.maxBasisPct).toFixed(2)}%`);
  if (m.oiToSpotVol !== null && m.oiToSpotVol >= CAPS.oiToSpotVol) f.push(`OI is ${(m.oiToSpotVol * 100).toFixed(0)}% of global 24h spot volume`);
  if (m.suspectLegs && m.suspectLegs.length) f.push(`price mismatch on ${m.suspectLegs.join(', ')} (excluded from score)`);
  if (m.authorityLive) f.push(`mint or freeze authority still set on the Solana mint`);
  if (m.top10Pct !== null && m.top10Pct >= 60) f.push(`top-10 holders own ${m.top10Pct.toFixed(0)}% of supply`);
  return f;
}

// ---------- alerts ----------
export const DEFAULT_RULES = [
  { id: 'score', label: 'Risk score ≥', field: 'score', op: '>=', value: 60, on: true },
  { id: 'funding', label: '|Funding APR| ≥ (%)', field: 'maxAbsFundingAprPct', op: '>=', value: 50, on: true },
  { id: 'thin', label: 'Thin-ice ratio ≥', field: 'thinIce', op: '>=', value: 0.5, on: true },
  { id: 'carry', label: '|Carry vs Hyperliquid| ≥ (% APR)', field: 'absCarryHl', op: '>=', value: 25, on: true },
  { id: 'basis', label: '|Basis| ≥ (%)', field: 'maxAbsBasisPct', op: '>=', value: 1, on: false },
];

export function evaluateAlerts(markets, rules, minOiUsd = 0) {
  const hits = [];
  for (const m of markets) {
    if (m.oiUsd < minOiUsd) continue;
    const vals = { score: m.risk.score, maxAbsFundingAprPct: m.maxAbsFundingAprPct, thinIce: m.thinIce, absCarryHl: m.carryVsHlAprPct === null ? null : Math.abs(m.carryVsHlAprPct), maxAbsBasisPct: m.maxAbsBasisPct };
    for (const r of rules) {
      if (!r.on) continue;
      const v = vals[r.field];
      if (v === null || v === undefined) continue;
      if (r.op === '>=' ? v >= r.value : v <= r.value) hits.push({ ruleId: r.id, key: m.key, base: m.base, label: r.label, value: v, threshold: r.value });
    }
  }
  return hits;
}

// ---------- loading ----------
let coinsListCache = null;

export async function loadSnapshot(client, { fundingOverrides = {}, onProgress = () => {}, holdersFor = 0, solMapCache = null } = {}) {
  const started = Date.now();
  const errors = [];
  const solTickers = [];
  const refTickers = [];
  const venueMeta = [];
  for (const v of [...SOLANA_VENUES, ...REF_VENUES]) {
    onProgress(`Loading ${v.name} perps`);
    try {
      const d = await client.cg(`/derivatives/exchanges/${v.id}?include_tickers=unexpired`, v.name);
      const isRef = REF_VENUES.includes(v);
      const tickers = (d.tickers || []).filter((t) => t.contract_type === 'perpetual' && (!isRef || /^(USDT|USDC|USD)$/i.test(t.target || '')));
      const norm = tickers.map((t) => normaliseTicker(t, v, fundingOverrides[v.id]));
      (isRef ? refTickers : solTickers).push(...norm);
      venueMeta.push({ id: v.id, name: v.name, ref: isRef, oiBtc: num(d.open_interest_btc), vol24hBtc: num(d.trade_volume_24h_btc), pairs: tickers.length, url: d.url, fundingHours: fundingOverrides[v.id] || v.fundingHours, intervalSource: v.intervalSource });
    } catch (e) { errors.push(e.message); }
  }

  onProgress('Mapping coins to Solana mints');
  // The coin -> Solana mint map changes rarely; callers may pass a cache ({ get(), set(map) }) to skip the 4 MB list.
  let solMap = solMapCache?.get?.() || null;
  if (!solMap) {
    if (!coinsListCache) {
      try { coinsListCache = await client.cg('/coins/list?include_platform=true', 'coins list'); } catch (e) { errors.push(e.message); coinsListCache = null; }
    }
    solMap = buildSolanaMap(coinsListCache || []);
    if (coinsListCache) solMapCache?.set?.(solMap);
  }
  // Work on a copy: the native flag is refined per snapshot below.
  solMap = Object.fromEntries(Object.entries(solMap).map(([k, v]) => [k, { mint: v.mint, native: v.platforms ? v.platforms === 1 : v.native, platforms: v.platforms }]));

  const coinIds = [...new Set(solTickers.map((t) => t.coinId).filter(Boolean))];
  const spot = {};
  for (let i = 0; i < coinIds.length; i += 100) {
    onProgress('Loading CoinGecko spot prices');
    const ids = coinIds.slice(i, i + 100).join(',');
    try {
      Object.assign(spot, await client.cg(`/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_vol=true&include_market_cap=true`, 'spot prices'));
    } catch (e) { errors.push(e.message); }
  }

  const solMints = [...new Set(coinIds.map((id) => solMap[id]).filter(Boolean).map((s) => s.mint))];
  const onchain = {};
  for (let i = 0; i < solMints.length; i += 30) {
    onProgress('Loading onchain Solana liquidity');
    try {
      const d = await client.onchain(`/networks/solana/tokens/multi/${solMints.slice(i, i + 30).join(',')}`, 'onchain tokens');
      for (const t of d.data || []) {
        const a = t.attributes || {};
        onchain[a.address] = { reserveUsd: num(a.total_reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), fdvUsd: num(a.fdv_usd), priceUsd: num(a.price_usd), symbol: a.symbol, name: a.name };
      }
    } catch (e) { errors.push(e.message); }
  }

  // Solana-native test: does the Solana mint carry at least half of the coin's market value?
  // (WIF/JUP pass even though they are bridged elsewhere; wrapped ETH or BTC on Solana fail.)
  for (const id of coinIds) {
    const sm = solMap[id];
    if (!sm || id === 'solana') continue;
    const oc = onchain[sm.mint];
    const mcap = spot[id] ? num(spot[id].usd_market_cap) : null;
    if (oc && oc.fdvUsd && mcap) {
      sm.supplyShare = oc.fdvUsd / mcap;
      sm.native = sm.supplyShare >= NATIVE_SUPPLY_SHARE;
    }
  }
  const nativeMints = [...new Set(coinIds.map((id) => solMap[id]).filter((s) => s && s.native).map((s) => s.mint))];
  onProgress('Reading mint accounts from Solana');
  const mints = {};
  for (let i = 0; i < nativeMints.length; i += 10) {
    // publicnode caps getMultipleAccounts at 10 keys; dedicated RPCs (Helius) allow 100.
    const chunk = nativeMints.slice(i, i + 10);
    try {
      const r = await client.rpc('getMultipleAccounts', [chunk, { encoding: 'jsonParsed' }]);
      r.value.forEach((acc, j) => {
        const info = acc?.data?.parsed?.info;
        if (info) mints[chunk[j]] = { mintAuthority: info.mintAuthority || null, freezeAuthority: info.freezeAuthority || null, supply: info.supply, decimals: info.decimals, program: acc.owner };
      });
    } catch (e) { errors.push(e.message); }
  }

  let markets = buildMarkets({ solTickers, refTickers, spot, solMap, onchain, mints });

  // Optional: holder concentration for the riskiest native tokens (one call each, so keep it small in keyless mode).
  const holders = {};
  if (holdersFor > 0) {
    const targets = markets.filter((m) => m.solanaNative && m.coinId !== 'solana').slice(0, holdersFor);
    for (const m of targets) {
      onProgress(`Holder concentration: ${m.base}`);
      try { holders[m.solanaMint] = await loadHolders(client, m.solanaMint); } catch (e) { errors.push(e.message); }
    }
    markets = buildMarkets({ solTickers, refTickers, spot, solMap, onchain, mints, holders });
  }

  return { at: new Date().toISOString(), ms: Date.now() - started, plan: client.plan, calls: client.calls, venues: venueMeta, markets, holders, errors, raw: { solTickers, refTickers, spot, solMap, onchain, mints } };
}

export async function loadHolders(client, mint) {
  const d = await client.onchain(`/networks/solana/tokens/${mint}/info`, 'token info');
  const h = d?.data?.attributes?.holders;
  if (!h || !h.distribution_percentage) return null;
  return { count: num(h.count), top10Pct: num(h.distribution_percentage.top_10), updated: h.last_updated, gtScore: num(d.data.attributes.gt_score) };
}

export function rebuildWithHolders(snap, holders) {
  const r = snap.raw;
  const markets = buildMarkets({ ...r, holders });
  return { ...snap, markets, holders };
}

// ---------- formatting helpers (shared by UI + CLI) ----------
export function fmtUsd(v) {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'k';
  if (a >= 1) return '$' + v.toFixed(2);
  return '$' + v.toPrecision(3);
}
export function fmtPct(v, d = 1) {
  if (v === null || v === undefined) return '—';
  return (v > 0 ? '+' : '') + v.toFixed(d) + '%';
}

export function toCsv(markets) {
  const cols = ['base', 'assetClass', 'venues', 'oiUsd', 'vol24hUsd', 'fundingAprPct', 'maxAbsFundingAprPct', 'maxBasisPct', 'oiToSpotVol', 'onchainReserveUsd', 'thinIce', 'top10Pct', 'carryVsHlAprPct', 'carryVsBnAprPct', 'score'];
  const rows = markets.map((m) => cols.map((c) => {
    const v = c === 'score' ? m.risk.score : c === 'venues' ? m.venues.join('/') : m[c];
    return v === null || v === undefined ? '' : typeof v === 'number' ? +v.toFixed(6) : JSON.stringify(String(v));
  }).join(','));
  return [cols.join(','), ...rows].join('\n');
}
