import {
  makeClient, loadSnapshot, loadHolders, rebuildWithHolders, evaluateAlerts, DEFAULT_RULES, WEIGHTS, CAPS,
  fmtUsd, fmtPct, riskLabel, toCsv, fundingResolutionApr, SOLANA_VENUES, REF_VENUES, MIN_LEG_USD, SUSPECT_BASIS_PCT, NATIVE_SUPPLY_SHARE,
} from './core.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('thinice.' + k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem('thinice.' + k, JSON.stringify(v)) };

const state = {
  snap: null, tab: 'radar', sort: { key: 'score', dir: -1 }, holders: {}, loading: false,
  settings: LS.get('settings', { plan: 'public', key: '', rpc: '', auto: 0 }),
  rules: LS.get('rules', DEFAULT_RULES), alertLog: LS.get('alertLog', []), seenAlerts: new Set(LS.get('seen', [])), newAlerts: 0, timer: null,
};

// ---------- loading ----------
const solMapCache = {
  get() { const c = LS.get('solmap', null); return c && Date.now() - c.t < 24 * 3600e3 ? c.map : null; },
  set(map) { try { LS.set('solmap', { t: Date.now(), map }); } catch { /* quota: skip cache */ } },
};
async function refresh() {
  if (state.loading) return;
  state.loading = true;
  $('#btn-refresh').disabled = true;
  if (!state.snap) $('#view').innerHTML = `<div class="loading"><span class="spin">❄</span><p>Loading Solana perp venues from CoinGecko…</p><p class="muted small">Keyless mode spaces requests out to respect public rate limits (~25 s). Add a key in “Data source” for faster loads.</p></div>`;
  const s = state.settings;
  const client = makeClient({ plan: s.plan, key: s.key, rpcUrl: s.rpc || undefined, log: (m) => setStatus(m) });
  try {
    let snap = await loadSnapshot(client, { onProgress: (m) => setStatus(m + '…'), solMapCache });
    if (!snap.markets.length) throw new Error(snap.errors[0] || 'no data');
    if (Object.keys(state.holders).length) snap = rebuildWithHolders(snap, state.holders);
    snap.client = client;
    state.snap = snap;
    window.__thinice = snap;
    if (snap.errors.length) console.warn('Thin Ice warnings:', snap.errors.join(' | '));
    checkAlerts();
    setStatus(`Live · ${new Date(snap.at).toLocaleTimeString()} · ${snap.plan} API · ${snap.calls} calls${snap.errors.length ? ' · ' + snap.errors.length + ' warning(s)' : ''}`, 'live');
  } catch (e) {
    setStatus('Live load failed: ' + e.message, 'err');
    if (!state.snap) await loadSample(e.message);
  } finally {
    state.loading = false;
    $('#btn-refresh').disabled = false;
    render();
  }
}

async function loadSample(reason) {
  try {
    const snap = await (await fetch('assets/sample-snapshot.json')).json();
    snap.sample = true;
    snap.client = makeClient({ plan: 'public' });
    state.snap = snap;
    setStatus(`Recorded snapshot from ${new Date(snap.at).toLocaleString()} (live load failed: ${reason}). Press Refresh to retry.`, 'err');
  } catch { $('#view').innerHTML = `<div class="empty">Could not load data: ${esc(reason)}</div>`; }
}

function setStatus(text, cls = '') { const el = $('#status'); el.textContent = text; el.className = 'pill ' + cls; el.title = text; }

function scheduleAuto() {
  clearInterval(state.timer);
  if (+state.settings.auto > 0) state.timer = setInterval(refresh, +state.settings.auto * 1000);
}

// ---------- filters ----------
function filtered() {
  if (!state.snap) return [];
  const q = $('#q').value.trim().toUpperCase();
  const cls = $('#cls').value;
  const minOi = +$('#minoi').value;
  return state.snap.markets.filter((m) => {
    if (m.oiUsd < minOi) return false;
    if (q && !m.base.includes(q) && !(m.coinId || '').toUpperCase().includes(q)) return false;
    if (cls === 'native') return m.solanaNative;
    if (cls !== 'all') return m.assetClass === cls;
    return true;
  });
}

const sorters = {
  base: (m) => m.base, score: (m) => m.risk.score ?? -1, oi: (m) => m.oiUsd, funding: (m) => Math.abs(m.fundingAprPct ?? 0),
  basis: (m) => m.maxAbsBasisPct ?? -1, crowd: (m) => m.oiToSpotVol ?? -1, ice: (m) => m.thinIce ?? -1,
  carry: (m) => Math.abs(m.carryVsHlAprPct ?? m.carryVsBnAprPct ?? 0), spread: (m) => m.fundingSpreadAprPct ?? -1,
};
function sorted(list) {
  const f = sorters[state.sort.key] || sorters.score;
  return [...list].sort((a, b) => { const x = f(a), y = f(b); return (x > y ? 1 : x < y ? -1 : 0) * state.sort.dir; });
}

// ---------- render ----------
const cls = (v) => (v === null || v === undefined ? '' : v > 0 ? 'pos' : v < 0 ? 'neg' : '');
const scoreColor = (s) => (s >= 60 ? 'var(--bad)' : s >= 35 ? 'var(--warn)' : 'var(--ok)');
const lblCls = (s) => (s >= 60 ? 'thin' : s >= 35 ? 'watch' : 'solid');
function scoreCell(m) {
  const s = m.risk.score;
  if (s === null) return '—';
  return `<span class="score"><span class="lbl ${lblCls(s)}">${riskLabel(s)}</span><b>${s}</b><span class="bar"><i style="width:${s}%;background:${scoreColor(s)}"></i></span></span>`;
}
function chips(m) {
  const c = m.venues.map((v) => `<span class="chip">${esc(v.split(' ')[0])}</span>`);
  if (m.solanaNative) c.unshift('<span class="chip native">Solana-native</span>');
  if (m.assetClass === 'RWA') c.unshift('<span class="chip rwa">RWA</span>');
  return `<div class="chips">${c.join('')}</div>`;
}

function renderKpis() {
  const el = $('#kpis');
  const snap = state.snap;
  if (!snap) { el.innerHTML = ''; return; }
  const ms = snap.markets;
  const oi = ms.reduce((a, m) => a + m.oiUsd, 0);
  const big = ms.filter((m) => m.oiUsd >= 50000);
  const hot = big.filter((m) => m.maxAbsFundingAprPct !== null).sort((a, b) => b.maxAbsFundingAprPct - a.maxAbsFundingAprPct)[0];
  const ice = ms.filter((m) => m.thinIce !== null).sort((a, b) => b.thinIce - a.thinIce)[0];
  const carry = big.filter((m) => m.carryVsHlAprPct !== null).sort((a, b) => Math.abs(b.carryVsHlAprPct) - Math.abs(a.carryVsHlAprPct))[0];
  const thin = ms.filter((m) => (m.risk.score ?? 0) >= 60).length;
  const k = (l, v, h, key) => `<div class="kpi ${key ? 'click' : ''}" ${key ? `data-key="${esc(key)}"` : ''}><div class="l">${l}</div><div class="v">${v}</div><div class="h">${h}</div></div>`;
  el.innerHTML = [
    k('Solana perp OI tracked', fmtUsd(oi), `${ms.length} underlyings · ${snap.venues.filter((v) => !v.ref).length} venues`),
    k('On thin ice', thin, 'markets with risk score ≥ 60'),
    hot ? k('Hottest funding (OI ≥ $50k)', fmtPct(hot.maxAbsFundingAprPct * Math.sign(hot.fundingAprPct || 1), 0) + ' APR', esc(hot.base) + ' · ' + esc(hot.venues.join(', ')), hot.key) : k('Hottest funding', '—', ''),
    ice ? k('Thinnest ice (OI ÷ onchain liq.)', ice.thinIce.toFixed(2) + '×', `${esc(ice.base)}: ${fmtUsd(ice.oiUsd)} OI vs ${fmtUsd(ice.onchainReserveUsd)} liquidity`, ice.key) : k('Thinnest ice', '—', 'needs Solana-native tokens'),
    carry ? k('Widest carry vs Hyperliquid', fmtPct(carry.carryVsHlAprPct, 0) + ' APR', esc(carry.base) + ' (OI-weighted Solana funding − HL funding)', carry.key) : k('Widest carry vs Hyperliquid', '—', ''),
  ].join('');
  el.querySelectorAll('.kpi.click').forEach((n) => n.onclick = () => openDrawer(n.dataset.key));
}

function th(label, key, extra = '') { const on = state.sort.key === key; return `<th data-sort="${key}" class="${extra}">${label}${on ? (state.sort.dir < 0 ? ' ↓' : ' ↑') : ''}</th>`; }

function renderRadar(list) {
  if (!list.length) return '<div class="card empty">No markets match these filters.</div>';
  return `<div class="card"><table><thead><tr>
    ${th('Market', 'base')}${th('Risk', 'score')}${th('Open interest', 'oi')}${th('Funding APR*', 'funding')}${th('Max basis', 'basis')}${th('OI ÷ spot vol', 'crowd', 'hide-sm')}${th('Thin-ice', 'ice')}<th class="flag">Why</th>
  </tr></thead><tbody>${sorted(list).map((m) => `<tr data-key="${esc(m.key)}">
    <td><div class="sym">${esc(m.base)}</div>${chips(m)}</td>
    <td>${scoreCell(m)}</td>
    <td>${fmtUsd(m.oiUsd)}</td>
    <td class="${cls(m.fundingAprPct)}">${fmtPct(m.fundingAprPct, 1)}</td>
    <td class="${cls(m.maxBasisPct)}">${fmtPct(m.maxBasisPct, 2)}</td>
    <td class="hide-sm">${m.oiToSpotVol === null ? '—' : (m.oiToSpotVol * 100).toFixed(1) + '%'}</td>
    <td>${m.thinIce === null ? '<span class="muted">—</span>' : m.thinIce.toFixed(3) + '×'}</td>
    <td class="flag">${esc(m.flags[0] || '')}${m.flags.length > 1 ? ` <span class="muted">+${m.flags.length - 1}</span>` : ''}</td>
  </tr>`).join('')}</tbody></table></div>
  <p class="muted small">* OI-weighted across Solana venues; positive = longs pay shorts. CoinGecko rounds funding to 0.001% per interval, so an hourly rate is only accurate to about ±${fundingResolutionApr(1).toFixed(1)}% APR. Click a row for the breakdown. ${attrib()}</p>`;
}

function renderCarry(list) {
  const rows = list.filter((m) => m.legs.length > 1 || m.hl || m.bn);
  if (!rows.length) return '<div class="card empty">No markets match these filters.</div>';
  const solCols = SOLANA_VENUES.map((v) => v.id);
  const legApr = (m, id) => { const l = m.legs.find((x) => x.venueId === id); return l ? l.fundingAprPct : null; };
  const c = (v) => `<td class="${cls(v)}">${fmtPct(v, 1)}</td>`;
  return `<div class="card"><table><thead><tr>${th('Market', 'base')}${th('OI', 'oi')}
    ${SOLANA_VENUES.map((v) => `<th>${esc(v.name.split(' ')[0])}</th>`).join('')}
    <th>Hyperliquid</th><th>Binance</th>${th('Solana venue spread', 'spread')}${th('Carry vs HL', 'carry')}<th>Carry vs Binance</th></tr></thead>
    <tbody>${sorted(rows).map((m) => `<tr data-key="${esc(m.key)}"><td><div class="sym">${esc(m.base)}</div>${chips(m)}</td><td>${fmtUsd(m.oiUsd)}</td>
    ${solCols.map((id) => c(legApr(m, id))).join('')}${c(m.hl?.fundingAprPct ?? null)}${c(m.bn?.fundingAprPct ?? null)}
    <td>${m.fundingSpreadAprPct === null ? '—' : m.fundingSpreadAprPct.toFixed(1) + '%'}</td>${c(m.carryVsHlAprPct)}${c(m.carryVsBnAprPct)}</tr>`).join('')}</tbody></table></div>
    <p class="muted small">Annualised funding (APR, simple, no compounding). Carry = OI-weighted Solana funding − reference venue funding: a positive value means longs on Solana pay more than on the reference venue, so a short-Solana / long-reference pair would collect the difference before fees, slippage and liquidation risk. Not a recommendation. Binance assumes 8-hour funding. ${attrib()}</p>`;
}

function renderIce(list) {
  const rows = list.filter((m) => m.solanaNative && m.onchainReserveUsd).sort((a, b) => (b.thinIce ?? 0) - (a.thinIce ?? 0));
  if (!rows.length) return '<div class="card empty">No Solana-native markets match these filters.</div>';
  const max = Math.max(...rows.map((m) => m.thinIce), CAPS.thinIce);
  return `<div class="grid2"><div class="card method" style="padding:16px 18px">
      <h3 style="margin-top:0">Why this matters</h3>
      <p>Perp venues settle against an index built from spot markets. When perp open interest is large compared with the onchain liquidity of a long-tail token, a few spot trades can move the index, trigger liquidations or pay out a squeeze. This is the setup behind the 2022 Mango Markets exploit.</p>
      <p><b>Thin-ice ratio</b> = OI on Solana perp venues ÷ USD liquidity across all of the token's Solana DEX pools (CoinGecko onchain <code>total_reserve_in_usd</code>). At ${CAPS.thinIce}× it counts as fully risky in the score.</p>
      <p class="muted">Solana-native = the Solana mint holds ≥ ${NATIVE_SUPPLY_SHARE * 100}% of the coin's market cap (onchain FDV ÷ CoinGecko market cap), so wrapped BTC/ETH on Solana are excluded.</p>
      <button class="btn small" id="btn-holders">Load holder concentration for top 8</button>
    </div>
    <div class="card"><div class="ice-head"><span>Token</span><span>Thin-ice ratio</span><span>Perp OI</span><span>Onchain liq.</span></div>
    ${rows.map((m) => `<div class="ice-row" data-key="${esc(m.key)}"><span class="sym">${esc(m.base)}</span>
      <span class="ice-track" title="${m.thinIce.toFixed(4)}×"><i style="width:${Math.max(1.5, (m.thinIce / max) * 100)}%"></i></span>
      <span>${fmtUsd(m.oiUsd)}</span><span>${fmtUsd(m.onchainReserveUsd)}</span></div>`).join('')}
    </div></div><p class="muted small">${attrib()}</p>`;
}

function renderAlerts() {
  const rules = state.rules;
  return `<div class="grid2"><div class="card">
    <div class="rule"><b>Rules</b><span class="muted small">checked on every refresh</span></div>
    ${rules.map((r, i) => `<div class="rule"><label><input type="checkbox" data-rule="${i}" ${r.on ? 'checked' : ''}/> ${esc(r.label)}</label><input type="number" step="any" data-rv="${i}" value="${r.value}"/></div>`).join('')}
    <div class="rule"><span class="muted small">Only markets with OI above the filter in the toolbar.</span><button class="btn small" id="btn-notify">🔔 Browser notifications</button></div>
    <div class="rule"><button class="btn ghost small" id="btn-clear">Clear log</button><button class="btn small" id="btn-check">Check now</button></div>
  </div>
  <div class="card log">${state.alertLog.length ? state.alertLog.map((a) => `<div class="${a.isNew ? 'new' : ''}" data-key="${esc(a.key)}">⚠ <b>${esc(a.base)}</b> · ${esc(a.label)} ${a.threshold} → now <b>${(+a.value).toFixed(2)}</b> <span class="muted">· ${new Date(a.t).toLocaleTimeString()}</span></div>`).join('') : '<div class="empty">No alerts yet.</div>'}</div></div>`;
}

function renderMethod() {
  const v = (state.snap?.venues || []);
  return `<div class="card method" style="padding:18px 22px">
  <h3 style="margin-top:0">What Thin Ice measures</h3>
  <p>For every perpetual listed on Solana perp venues, Thin Ice joins CoinGecko derivatives tickers with CoinGecko spot prices, CoinGecko onchain (Solana DEX) data and the token's mint account read from Solana RPC, then scores how fragile each market is <i>right now</i>.</p>
  <table><thead><tr><th>Component</th><th>Input</th><th>Fully risky at</th><th>Weight</th></tr></thead><tbody>
    <tr><td>Funding</td><td>max |funding APR| across Solana venues</td><td>${CAPS.fundingAprPct}% APR</td><td>${WEIGHTS.funding}</td></tr>
    <tr><td>Basis</td><td>max |perp price ÷ CoinGecko spot − 1| (venue index for RWAs)</td><td>${CAPS.basisPct}%</td><td>${WEIGHTS.basis}</td></tr>
    <tr><td>Crowding</td><td>Solana OI ÷ global 24h spot volume</td><td>${CAPS.oiToSpotVol * 100}%</td><td>${WEIGHTS.crowding}</td></tr>
    <tr><td>Thin ice</td><td>Solana OI ÷ Solana DEX liquidity (Solana-native only)</td><td>${CAPS.thinIce}×</td><td>${WEIGHTS.thinIce}</td></tr>
    <tr><td>Concentration</td><td>top-10 holders' share (CoinGecko onchain token info, on demand)</td><td>80% (0 below 30%)</td><td>${WEIGHTS.concentration}</td></tr>
    <tr><td>Authority</td><td>mint or freeze authority still set (Solana RPC)</td><td>set</td><td>${WEIGHTS.authority}</td></tr>
  </tbody></table>
  <p>Score = weighted average of the components that have data, × 100. Missing inputs are left out rather than guessed; the drawer shows the coverage. Labels: ≥ 60 thin ice, ≥ 35 watch, else solid.</p>
  <h3>Data hygiene</h3>
  <ul><li>Legs with less than $${MIN_LEG_USD.toLocaleString()} of OI + 24h volume are ignored (dust pools give meaningless prices).</li>
  <li>1,000× contracts (kPEPE, kBONK) are detected from the price ratio and normalised.</li>
  <li>A leg more than ${SUSPECT_BASIS_PCT}% away from spot is flagged as a price mismatch and kept out of the score.</li>
  <li>Stocks and RWAs outside US market hours are flagged: their perps trade without a live reference price, so weekend funding and basis are noisy by nature.</li></ul>
  <h3>Funding intervals</h3>
  <table><thead><tr><th>Venue</th><th>Interval</th><th>Source</th></tr></thead><tbody>
  ${[...SOLANA_VENUES, ...REF_VENUES].map((x) => `<tr><td>${esc(x.name)}</td><td>${x.fundingHours}h</td><td class="flag">${esc(x.intervalSource)}</td></tr>`).join('')}</tbody></table>
  <p class="muted">Snapshot: ${state.snap ? esc(state.snap.at) : '—'} · ${v.length} venues · Not financial advice. ${attrib()}</p></div>`;
}

const attrib = () => 'Data by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener">CoinGecko API</a>.';

function render() {
  renderKpis();
  const list = filtered();
  const view = $('#view');
  if (!state.snap) return;
  const html = { radar: renderRadar, carry: renderCarry, ice: renderIce, alerts: renderAlerts, method: renderMethod }[state.tab](list);
  view.innerHTML = (state.snap.sample ? `<div class="pill err" style="margin-bottom:10px;max-width:none">Showing a recorded snapshot (${esc(state.snap.at)}), not live data.</div>` : '') + html;
  view.querySelectorAll('[data-key]').forEach((n) => n.addEventListener('click', () => openDrawer(n.dataset.key)));
  view.querySelectorAll('th[data-sort]').forEach((n) => n.addEventListener('click', () => {
    const k = n.dataset.sort; state.sort = { key: k, dir: state.sort.key === k ? -state.sort.dir : -1 }; render();
  }));
  const hb = $('#btn-holders'); if (hb) hb.onclick = () => loadTopHolders(8);
  view.querySelectorAll('[data-rule]').forEach((n) => n.onchange = () => { state.rules[+n.dataset.rule].on = n.checked; LS.set('rules', state.rules); });
  view.querySelectorAll('[data-rv]').forEach((n) => n.onchange = () => { state.rules[+n.dataset.rv].value = +n.value; LS.set('rules', state.rules); });
  const nb = $('#btn-notify'); if (nb) nb.onclick = () => Notification?.requestPermission?.().then((p) => setStatus('Notifications: ' + p));
  const cb = $('#btn-clear'); if (cb) cb.onclick = () => { state.alertLog = []; state.seenAlerts = new Set(); LS.set('alertLog', []); LS.set('seen', []); render(); };
  const ck = $('#btn-check'); if (ck) ck.onclick = () => { checkAlerts(); render(); };
  $('#alert-count').textContent = state.newAlerts || '';
}

// ---------- alerts ----------
function checkAlerts() {
  if (!state.snap) return;
  const hits = evaluateAlerts(state.snap.markets, state.rules, +$('#minoi').value);
  state.alertLog.forEach((a) => (a.isNew = false));
  const fresh = [];
  for (const h of hits) {
    const id = h.ruleId + '|' + h.key;
    if (state.seenAlerts.has(id)) continue;
    state.seenAlerts.add(id);
    fresh.push({ ...h, t: Date.now(), isNew: true });
  }
  state.alertLog = [...fresh, ...state.alertLog].slice(0, 300);
  state.newAlerts = fresh.length;
  LS.set('alertLog', state.alertLog); LS.set('seen', [...state.seenAlerts]);
  if (fresh.length && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(`Thin Ice: ${fresh.length} new alert(s)`, { body: fresh.slice(0, 4).map((h) => `${h.base}: ${h.label} ${h.threshold}`).join('\n') });
  }
}

// ---------- holders ----------
async function loadTopHolders(n) {
  const snap = state.snap; if (!snap) return;
  const targets = snap.markets.filter((m) => m.solanaNative && m.coinId !== 'solana' && !state.holders[m.solanaMint]).sort((a, b) => (b.thinIce ?? 0) - (a.thinIce ?? 0)).slice(0, n);
  for (const m of targets) {
    setStatus(`Holder concentration: ${m.base}…`);
    try { state.holders[m.solanaMint] = await loadHolders(snap.client, m.solanaMint); } catch (e) { setStatus(e.message, 'err'); }
  }
  applyHolders();
  setStatus(`Holder data loaded for ${targets.length} tokens`, 'live');
}
function applyHolders() {
  const keep = { client: state.snap.client, sample: state.snap.sample };
  state.snap = Object.assign(rebuildWithHolders(state.snap, state.holders), keep);
  render();
}

// ---------- drawer ----------
function openDrawer(key) {
  const m = state.snap?.markets.find((x) => x.key === key);
  if (!m) return;
  const parts = m.risk.parts;
  const rowsBreak = Object.keys(WEIGHTS).map((k) => {
    const has = parts[k] !== undefined;
    const input = { funding: fmtPct(m.maxAbsFundingAprPct, 1) + ' APR', basis: fmtPct(m.maxAbsBasisPct, 2), crowding: m.oiToSpotVol === null ? null : (m.oiToSpotVol * 100).toFixed(2) + '%', thinIce: m.thinIce === null ? null : m.thinIce.toFixed(4) + '×', concentration: m.top10Pct === null ? null : m.top10Pct.toFixed(1) + '%', authority: m.authorityLive === null ? null : (m.authorityLive ? 'set' : 'revoked') }[k];
    return `<tr><td>${k}</td><td>${has ? esc(input) : '<span class="muted">no data</span>'}</td><td>${WEIGHTS[k]}</td><td>${has ? (parts[k] * 100).toFixed(0) + '%' : '—'}</td></tr>`;
  }).join('');
  const legs = m.legs.map((l) => `<tr><td>${l.tradeUrl ? `<a href="${esc(l.tradeUrl)}" target="_blank" rel="noopener">${esc(l.venue.split(' ')[0])}</a>` : esc(l.venue)}<div class="muted">${esc(l.symbol)}${l.multiplier > 1 ? ' · ×' + l.multiplier : ''}${l.suspect ? ' · <span class="neg">price mismatch</span>' : ''}</div></td>
    <td>${l.last === null ? '—' : '$' + (l.last / l.multiplier).toPrecision(6)}</td><td class="${cls(l.basisPct)}">${fmtPct(l.basisPct, 3)}</td>
    <td>${l.fundingPct === null ? '—' : l.fundingPct + '%/' + l.fundingHours + 'h'}</td><td class="${cls(l.fundingAprPct)}">${fmtPct(l.fundingAprPct, 1)}</td><td>${fmtUsd(l.oiUsd)}</td><td>${fmtUsd(l.vol24hUsd)}</td></tr>`).join('');
  const ref = (name, r) => r ? `<tr><td>${name}</td><td>$${(+r.last).toPrecision(6)}</td><td></td><td></td><td class="${cls(r.fundingAprPct)}">${fmtPct(r.fundingAprPct, 1)}</td><td>${fmtUsd(r.oiUsd)}</td><td></td></tr>` : '';
  const short = (a) => a ? esc(a.slice(0, 4) + '…' + a.slice(-4)) : 'none';
  const links = [
    m.coinId ? `<a href="https://www.coingecko.com/en/coins/${esc(m.coinId)}" target="_blank" rel="noopener">CoinGecko</a>` : '',
    m.solanaMint ? `<a href="https://www.geckoterminal.com/solana/tokens/${esc(m.solanaMint)}" target="_blank" rel="noopener">GeckoTerminal pools</a>` : '',
    m.solanaMint ? `<a href="https://solscan.io/token/${esc(m.solanaMint)}" target="_blank" rel="noopener">Solscan mint</a>` : '',
  ].join('');
  $('#drawer-body').innerHTML = `
    <h2>${esc(m.base)} <span class="muted" style="font-size:14px">${esc(m.coinId || m.rwaId || '')}</span></h2>${chips(m)}
    <div class="big-score"><span class="n" style="color:${scoreColor(m.risk.score ?? 0)}">${m.risk.score ?? '—'}</span><div><span class="lbl ${lblCls(m.risk.score ?? 0)}">${riskLabel(m.risk.score)}</span><div class="muted small">data coverage ${(m.risk.coverage * 100).toFixed(0)}% of score weight</div></div></div>
    ${m.flags.length ? `<ul class="flags">${m.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : '<p class="muted">No red flags right now.</p>'}
    <h3>Venues</h3><table><thead><tr><th>Venue</th><th>Price</th><th>Basis</th><th>Funding</th><th>APR</th><th>OI</th><th>24h vol</th></tr></thead><tbody>${legs}${ref('Hyperliquid (ref)', m.hl)}${ref('Binance (ref)', m.bn)}</tbody></table>
    <p class="muted small">Basis vs ${esc(m.legs[0]?.basisRef || 'reference')}${m.spotUsd ? ' $' + m.spotUsd.toPrecision(6) : ''}. Global 24h spot volume ${fmtUsd(m.spotVol24hUsd)} · market cap ${fmtUsd(m.marketCapUsd)}.</p>
    <h3>Score breakdown</h3><table><thead><tr><th>Component</th><th>Input</th><th>Weight</th><th>Risk</th></tr></thead><tbody>${rowsBreak}</tbody></table>
    ${m.solanaMint ? `<h3>On Solana</h3><div class="kv">
      <div>Mint</div><div><code>${short(m.solanaMint)}</code> ${m.solanaNative ? '<span class="chip native">native</span>' : '<span class="chip">bridged / minor</span>'}</div>
      <div>Solana share of mcap</div><div>${m.solanaSupplyShare === null ? '—' : m.solanaSupplyShare >= 1 ? '≥ 100% <span class="muted">(Solana FDV ≥ circulating market cap)</span>' : (m.solanaSupplyShare * 100).toFixed(0) + '%'}</div>
      ${m.solanaNative ? `<div>DEX liquidity</div><div>${fmtUsd(m.onchainReserveUsd)} (24h DEX vol ${fmtUsd(m.onchainVol24hUsd)})</div>
      <div>Mint authority</div><div>${m.mintAuthority === undefined ? '—' : short(m.mintAuthority)}</div>
      <div>Freeze authority</div><div>${m.freezeAuthority === undefined ? '—' : short(m.freezeAuthority)}</div>
      <div>Top-10 holders</div><div>${m.top10Pct === null ? `<button class="btn small" id="btn-h1">Load</button>` : m.top10Pct.toFixed(1) + '% of supply · ' + (m.holdersCount ?? '—').toLocaleString() + ' holders'}</div>` : ''}
    </div>` : ''}
    <h3>Links</h3><div class="links">${links}</div>
    <p class="muted small" style="margin-top:22px">${attrib()} Mint accounts read live from Solana RPC. Not financial advice.</p>`;
  const b = $('#btn-h1');
  if (b) b.onclick = async () => { b.disabled = true; try { state.holders[m.solanaMint] = await loadHolders(state.snap.client, m.solanaMint); applyHolders(); openDrawer(key); } catch (e) { setStatus(e.message, 'err'); } };
  $('#drawer').classList.add('open'); $('#scrim').classList.add('open');
}
function closeDrawer() { $('#drawer').classList.remove('open'); $('#scrim').classList.remove('open'); }

// ---------- wiring ----------
document.querySelectorAll('.tab').forEach((t) => t.onclick = () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  state.tab = t.dataset.tab;
  if (state.tab === 'carry') state.sort = { key: 'carry', dir: -1 };
  else if (state.tab === 'radar' && ['carry', 'spread'].includes(state.sort.key)) state.sort = { key: 'score', dir: -1 };
  if (state.tab === 'alerts') state.newAlerts = 0;
  render();
});
['#q', '#cls', '#minoi'].forEach((s) => $(s).addEventListener('input', render));
$('#btn-refresh').onclick = refresh;
$('#drawer-close').onclick = closeDrawer; $('#scrim').onclick = closeDrawer;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
$('#btn-csv').onclick = () => {
  if (!state.snap) return;
  const blob = new Blob([toCsv(filtered()) + '\n# Data by CoinGecko API\n'], { type: 'text/csv' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `thin-ice-${state.snap.at.slice(0, 16)}.csv`; a.click();
};
$('#btn-settings').onclick = () => {
  const s = state.settings; $('#s-plan').value = s.plan; $('#s-key').value = s.key; $('#s-rpc').value = s.rpc; $('#s-auto').value = String(s.auto);
  $('#settings').showModal();
};
$('#settings').addEventListener('close', () => {
  if ($('#settings').returnValue !== 'save') return;
  state.settings = { plan: $('#s-plan').value, key: $('#s-key').value.trim(), rpc: $('#s-rpc').value.trim(), auto: +$('#s-auto').value };
  LS.set('settings', state.settings); scheduleAuto(); refresh();
});

const params = new URLSearchParams(location.search);
if (params.get('sample') === '1') loadSample('sample requested').then(render); else refresh();
scheduleAuto();
