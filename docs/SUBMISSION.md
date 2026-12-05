# Thin Ice — hackathon submission answers

Draft answers to paste into the submission forms. Numbers quoted come from the live session in `docs/screenshots/` (5 Dec 2026) and will differ on any other run.

---

## CoinGecko Long Tail — Trading & Financial Markets track

### Project name
Thin Ice

### One-line pitch
A live risk radar for perps on Solana venues. It shows where perp open interest is outgrowing a long-tail token's onchain liquidity, where funding and basis are stretched, and how Solana funding compares with Hyperliquid and Binance.

### What role does the CoinGecko API play?
CoinGecko supplies every market number in the app:

- **Derivatives**: `/derivatives/exchanges/{id}?include_tickers=unexpired` for Phoenix, Pacifica, GMTrade (GMX V2 Solana) and BULK gives the market universe, with funding rate, open interest, last price, index, volume and spread for each perp. The same endpoint for Hyperliquid and Binance Futures provides the reference funding used for carry.
- **Spot**: `/simple/price` with 24h volume and market cap gives the basis reference, the crowding ratio (OI ÷ global spot volume) and the market cap for the Solana-native test.
- **Platform map**: `/coins/list?include_platform=true` links each perp's `coin_id` to its Solana mint address.
- **Onchain**: `/onchain/networks/solana/tokens/multi/{mints}` gives the total DEX liquidity (`total_reserve_in_usd`), 24h DEX volume and FDV for each Solana token. Liquidity is the denominator of the thin-ice ratio, and FDV ÷ market cap decides whether a token is Solana-native. `/onchain/networks/solana/tokens/{mint}/info` provides top-10 holder concentration on demand.

The app runs keyless (public API + GeckoTerminal) or with a Demo or Pro/Analyst key. The risk maths lives in one module (`src/core.js`) with unit tests, and every screen carries the attribution "Data by CoinGecko API".

### How does it use Solana?
- The markets analysed are perps on Solana venues: Phoenix, Pacifica, GMTrade and BULK.
- Liquidity, DEX volume and holder data come from Solana DEX pools (CoinGecko onchain, `networks/solana`).
- The app reads SPL mint accounts directly from Solana RPC (`getMultipleAccounts`, jsonParsed) to check whether the mint or freeze authority is still set. That check feeds the score and the market drawer.
- It is read-only: no wallet connection, no transactions, no order placement.

### Feedback on the CoinGecko API
Things we ran into while building, offered as constructive notes:

1. **Funding precision.** `funding_rate` arrives rounded to 3 decimals (0.001%). For hourly venues that is about ±4.4% APR of uncertainty, which the UI has to show. More decimals would help.
2. **Funding interval is missing.** Tickers don't say how often funding is charged (1h vs 8h vs 4h). We had to hard-code intervals per venue from venue docs to annualise correctly. A `funding_interval_hours` field would remove that guesswork.
3. **Platform lookup is heavy.** Getting Solana mint addresses meant downloading the full `/coins/list?include_platform=true` (several MB). A filter by platform, or platform addresses on derivatives tickers, would help.
4. **Keyless 429s in the browser.** Rate-limit responses from the public API come without CORS headers, so browsers report a generic network error instead of a 429. We had to treat network errors as possible rate limits.
5. **What worked well:** `coin_id` / `rwa_id` on derivatives tickers made cross-venue grouping easy. `total_reserve_in_usd` on the multi-token onchain endpoint is exactly the "all pools" liquidity number this use case needs, 30 tokens per call.

---

## Solana Perps & Prediction Markets hackathon

### Project description
**Thin Ice — risk radar for Solana perps.**

Perp venues on Solana now list hundreds of markets, including long-tail memecoins and tokenised stocks. Traders and venue risk teams have no single view of which of those markets are fragile. Thin Ice scans every perp on Phoenix, Pacifica, GMTrade (GMX V2 Solana) and BULK and gives each underlying a transparent 0–100 risk score built from six inputs:

- **Funding**: max funding APR across Solana venues
- **Basis**: perp price vs CoinGecko spot (or the venue index for RWAs)
- **Crowding**: Solana OI ÷ global 24h spot volume
- **Thin ice**: Solana perp OI ÷ the token's total Solana DEX liquidity, the Mango-style manipulation setup
- **Holder concentration**: top-10 holders' share of supply
- **Mint/freeze authority**: read straight from the token's mint account via Solana RPC

Missing inputs are left out rather than guessed, and every market's drawer shows the exact inputs, weights and data coverage behind its score. Other views:
- a *Long-tail ice* ranking of Solana-native tokens
- a *Funding & carry* table comparing each Solana venue's funding with Hyperliquid and Binance
- configurable alerts with optional browser notifications
- a headless `npm run scan` CLI for the terminal

Several data-hygiene rules stop false alarms:
- dust pools are ignored
- 1,000× contracts are normalised
- legs with price mismatches are excluded
- tokenised stocks are flagged outside US market hours

Data comes from the CoinGecko API (derivatives, spot and onchain Solana endpoints) and Solana RPC. There are no dependencies and no backend: a static web page plus a Node CLI that share one tested core module. It works without an API key, and a key makes it faster.

Scope, honestly stated: Thin Ice covers perps only and does not include prediction markets. It is read-only, with no wallet connection and no trading. It was built on 5 December 2026 by Ionut Ciocan with AI assistance. MIT licensed. Not financial advice.
