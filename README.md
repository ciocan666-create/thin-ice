# ❄ Thin Ice — risk radar for Solana perps

**Thin Ice shows which perpetual markets on Solana venues are fragile right now.** It pulls every perp listed on Phoenix, Pacifica, GMTrade (GMX V2 Solana) and BULK from the CoinGecko API. Each one is compared against CoinGecko spot prices, Hyperliquid and Binance funding, the token's onchain Solana DEX liquidity, and its mint account read straight from Solana RPC. The result is one auditable risk score per market.

The headline metric is the **thin-ice ratio**: perp open interest on Solana venues ÷ the USD liquidity in all of the token's Solana DEX pools. When perp OI is large compared with the spot liquidity behind the index, a few spot trades can move the index and set off liquidations. That was the setup behind the 2022 Mango Markets exploit. Long-tail tokens are where this ratio gets dangerous, so they are the focus.

**Live demo: https://ciocan666-create.github.io/thin-ice/** (runs keyless on the public CoinGecko API; add a key in Settings for higher rate limits).

No build step, no dependencies, no backend. It is a static page plus a Node CLI that share one core module (`src/core.js`).

![Risk radar](docs/screenshots/1-radar.png)

## Features

- **Risk radar**: every Solana-listed perp underlying, ranked by a 0–100 score with a plain-English "why" column. Labels: ≥ 60 *thin ice*, ≥ 35 *watch*, otherwise *solid*.
- **Market drawer**: click any row for the per-venue price, basis, funding and OI, the Hyperliquid/Binance reference legs, the score breakdown per component, and Solana mint details (DEX liquidity, mint/freeze authority, top-10 holders). Links go to CoinGecko, GeckoTerminal and Solscan.
- **Long-tail ice**: Solana-native tokens ranked by thin-ice ratio, with on-demand holder concentration for the top 8.
- **Funding & carry**: annualised funding per Solana venue next to Hyperliquid and Binance, the spread between Solana venues, and carry vs each reference venue.
- **Alerts**: editable threshold rules (score, |funding|, thin-ice, |carry vs HL|, |basis|), checked on every refresh. Each rule fires once per market, results go to a local log, and browser notifications are optional.
- **Headless scan**: `npm run scan` prints the riskiest markets and alert hits in the terminal and can write JSON.
- **CSV export** of the current filtered view.
- **Data hygiene**:
  - Dust legs under $1,000 of OI + volume are ignored.
  - 1,000× contracts (kPEPE, kBONK) are detected and normalised.
  - Legs more than 15% from spot are flagged as price mismatches and kept out of the score.
  - Stock/RWA perps are flagged outside US market hours.
  - Missing inputs are dropped from the score, not guessed, and the drawer shows the data coverage.
- **Fallback**: if the live load fails (for example on a rate limit), the app shows a recorded real snapshot (`assets/sample-snapshot.json`) with a clear "recorded snapshot, not live data" banner. You can also force it with `?sample=1`.

| Market drawer (JTO) | Long-tail ice | Funding & carry |
|---|---|---|
| ![Drawer](docs/screenshots/2-drawer.png) | ![Long-tail ice](docs/screenshots/3-long-tail-ice.png) | ![Carry](docs/screenshots/4-carry.png) |

*Screenshots are from a live session on 5 Dec 2026. Values change with every refresh.*

## The score

Weighted average of the components that have data, × 100:

| Component | Input | Fully risky at | Weight |
|---|---|---|---|
| Funding | max \|funding APR\| across Solana venues | 100% APR | 20 |
| Basis | max \|perp price ÷ CoinGecko spot − 1\| (venue index for RWAs) | 2% | 20 |
| Crowding | Solana OI ÷ global 24h spot volume | 50% | 15 |
| Thin ice | Solana OI ÷ Solana DEX liquidity (Solana-native tokens only) | 0.25× | 25 |
| Concentration | top-10 holders' share of supply (loaded on demand) | 80% (0 below 30%) | 10 |
| Authority | mint or freeze authority still set on the Solana mint | set | 10 |

"Solana-native" means the Solana mint holds at least 50% of the coin's market cap (onchain FDV ÷ CoinGecko market cap). That keeps wrapped BTC/ETH on Solana out of the thin-ice metric. The *Method* tab in the app documents all of this, including the funding interval assumed for each venue.

## How the CoinGecko API is used

CoinGecko is the main data source. Every price, funding rate, OI figure and liquidity number comes from it:

| Endpoint | What Thin Ice takes from it |
|---|---|
| `GET /derivatives/exchanges/{id}?include_tickers=unexpired` for `phoenix`, `pacifica`, `gmx-perpetuals-v2-solana`, `bulk` (+ `hyperliquid`, `binance_futures` as references) | Perpetual tickers: `funding_rate`, `open_interest_usd`, `converted_last`, `index`, `converted_volume`, `bid_ask_spread`, `coin_id` / `rwa_id`, `trade_url` |
| `GET /coins/list?include_platform=true` | Maps each coin ID to its Solana mint address (cached in the browser for 24h) |
| `GET /simple/price?…&include_24hr_vol=true&include_market_cap=true` | Spot reference price for basis, global 24h spot volume for crowding, market cap for the Solana-native test |
| `GET /onchain/networks/solana/tokens/multi/{mints}` (batches of 30) | `total_reserve_in_usd` (DEX liquidity across all pools), 24h DEX volume, `fdv_usd` |
| `GET /onchain/networks/solana/tokens/{mint}/info` (on demand) | Holder count and top-10 holder distribution |

Access modes (`src/core.js` → `makeClient`):
- **Keyless** (default): `api.coingecko.com` plus `api.geckoterminal.com/api/v2` for onchain data (CoinGecko's public onchain API). Requests are spaced 1.5 s apart and retried with backoff on 429s, so a full load takes tens of seconds. The recorded sample needed 20 calls and about 42 s.
- **Demo key**: `api.coingecko.com` with `x_cg_demo_api_key`.
- **Pro / Analyst key**: `pro-api.coingecko.com` with `x_cg_pro_api_key`, including `/onchain`.

Every view and the CLI show "Data by CoinGecko API".

## How Solana is used

- **The market universe is Solana perps.** The four venues scanned (Phoenix, Pacifica, GMTrade, BULK) are perp venues on Solana. Hyperliquid and Binance are used only as references for funding and carry.
- **Onchain Solana liquidity.** Thin-ice ratio, DEX volume and holder data come from Solana DEX pools via CoinGecko's onchain API (`networks/solana`).
- **Solana RPC.** Thin Ice calls `getMultipleAccounts` (jsonParsed) on the SPL mint account of every Solana-native token, in chunks of 10. It reads `mintAuthority` and `freezeAuthority` for the authority risk component and the drawer. Default endpoint: `https://solana-rpc.publicnode.com`, configurable.

Thin Ice is **read-only**. It does not connect a wallet, sign or send transactions, or place orders.

## Setup

Requires Node 18+. No `npm install` needed: there are no dependencies.

```bash
npm start          # static server on http://localhost:5173 (PORT env var to change)
npm run scan       # headless scan in the terminal
npm test           # unit tests for the risk math (node:test)
```

Scan options: `node scan.mjs --top 15 --min-oi 10000 --holders 3 --json out.json`

Optional: `node scripts/record-sample.mjs` re-records `assets/sample-snapshot.json`.

### Optional API key

Everything works without a key on CoinGecko's public API. With a key it loads faster and is less likely to hit rate limits:

- **Browser**: open *⚙ Data source*, pick *Demo* or *Pro / hackathon Analyst*, and paste the key. The key is stored only in that browser's `localStorage` and sent only to CoinGecko. A custom Solana RPC URL and auto-refresh (2 or 5 min) are set in the same dialog.
- **CLI**: `cp .env.example .env` and set `COINGECKO_API_KEY`, `COINGECKO_PLAN` (`demo` or `pro`) and optionally `SOLANA_RPC_URL`. `.env` is git-ignored.

## Data sources

- [CoinGecko API](https://www.coingecko.com/en/api): derivatives tickers, spot prices, coin → platform map, onchain Solana token and pool data (GeckoTerminal endpoints in keyless mode).
- Solana RPC (default [PublicNode](https://solana-rpc.publicnode.com)): SPL mint accounts.
- Funding intervals per venue are hard-coded in `src/core.js` (`SOLANA_VENUES`, `REF_VENUES`) from venue documentation. CoinGecko reports funding per interval and rounds it to 0.001%, so an hourly rate is only accurate to about ±4.4% APR. The UI says so.

## Limitations

- Snapshot-based: no historical storage. Alerts are evaluated against each refresh.
- The score weights and caps are judgement calls, documented in the Method tab, not fitted to outcomes.
- Carry figures ignore fees, slippage and liquidation risk.
- **Not financial advice.**

## Docs

- [Hackathon submission answers](docs/SUBMISSION.md)
- [3-minute demo script](docs/DEMO_SCRIPT.md)

## Credits & license

Built on 5 December 2026 by Ionut Ciocan with AI assistance, for the CoinGecko Long Tail and Solana Perps & Prediction Markets hackathons.

Released under the [MIT License](LICENSE).
