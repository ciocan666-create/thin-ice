# Thin Ice — 3-minute demo script

Screen recording, 1440×900 browser window plus one terminal. Total: 2:55 of content + 5 s end card = 3:00.

**Before recording**
- `npm start`, open http://localhost:5173 and let the live load finish. The status pill should read "Live · … public API" (or demo/pro). If you have a key, set it under *⚙ Data source* first so refreshes are quick.
- Open the *Long-tail ice* tab once and press **Load holder concentration for top 8**, so JTO's drawer shows top-10 holders.
- Return to *Risk radar*, set the filter to *All assets* / *OI ≥ $10k*, and scroll to the top.
- Have a terminal ready in the project folder (font ≥ 16 pt).
- Live numbers differ from run to run. The figures below are from the 5 Dec 2026 screenshots, so **read the numbers on screen, not the ones in this script**. If a live load fails, the app falls back to a recorded snapshot with a red "recorded snapshot, not live data" banner. Say so if that happens.

---

## 1. Risk radar — 0:00–0:30 (30 s)

| Time | On screen | Caption | Voice-over |
|---|---|---|---|
| 0:00 | Full page, KPI row | **Thin Ice — risk radar for Solana perps** | "This is Thin Ice: a live risk radar for every perp on Solana venues: Phoenix, Pacifica, GMTrade and BULK." |
| 0:08 | Hover the KPI cards left → right | **Data by CoinGecko API + Solana RPC** | "It pulls derivatives, spot and onchain data from the CoinGecko API: here about $220M of OI across 162 underlyings." |
| 0:16 | Hover the top rows, point at the *Why* column | **Every score explains itself** | "Each market gets a 0-to-100 risk score from funding, basis, crowding, onchain liquidity, holders and mint authority, and the Why column says what is driving it." |
| 0:24 | Point at an RWA chip on COIN/MSTR | **Stocks flagged when their market is closed** | "Tokenised stocks are flagged outside US hours, because their perps trade without a live reference price." |

## 2. JTO drawer — 0:30–1:15 (45 s)

| Time | On screen | Caption | Voice-over |
|---|---|---|---|
| 0:30 | Type `JTO` in search, click the row | **Drill into any market** | "Let's open JTO, Jito's governance token, a Solana-native long-tail market." |
| 0:36 | Big score + flags | **Score 42 · watch · 100% data coverage** | "It scores 42, 'watch', with full data coverage. Two flags: funding around 61% APR on Phoenix, and the perp trading about 1.4% below spot." |
| 0:46 | Venues table | **Solana venue vs Hyperliquid & Binance** | "Phoenix longs are being paid while Hyperliquid and Binance funding is positive: a clear dislocation between venues." |
| 0:56 | Score breakdown table | **Inputs × weights, nothing hidden** | "The breakdown shows every input, its weight and how risky it is. Missing inputs are left out, never guessed." |
| 1:05 | *On Solana* section, then Links | **Mint read live from Solana RPC** | "Down here: Solana DEX liquidity from CoinGecko onchain, mint and freeze authority read from the mint account over RPC (both revoked), and top-10 holders at about half of supply." |
| 1:13 | Press Esc | — | — |

## 3. Long-tail ice — 1:15–1:55 (40 s)

| Time | On screen | Caption | Voice-over |
|---|---|---|---|
| 1:15 | Clear search, click *Long-tail ice* | **Thin-ice ratio = perp OI ÷ onchain liquidity** | "This is the core idea. Perp venues settle against spot. If perp OI is big compared with a token's real onchain liquidity, a few spot trades can move the index." |
| 1:25 | Point at the *Why this matters* card | **The Mango Markets setup** | "That is the setup behind the 2022 Mango Markets exploit. We divide Solana perp OI by the liquidity across all of the token's Solana DEX pools." |
| 1:35 | Hover RENDER's bar | **RENDER: $107.5k OI vs $313.3k liquidity** | "RENDER is at top: about a third of its entire Solana DEX liquidity is sitting in perp open interest." |
| 1:45 | Hover BP, JTO, then SOL at the bottom | **Native-only: wrapped BTC/ETH excluded** | "Only Solana-native tokens count, meaning the Solana mint carries at least half the market cap. Compare SOL at the bottom: $6.6M of OI against $16B of liquidity." |

## 4. Funding & carry — 1:55–2:25 (30 s)

| Time | On screen | Caption | Voice-over |
|---|---|---|---|
| 1:55 | Click *Funding & carry* | **Funding per venue, annualised** | "Funding & carry puts each Solana venue's funding next to Hyperliquid and Binance, annualised." |
| 2:03 | Point at the CRCL / MSTR rows | **Same asset, very different funding** | "The same tokenised stock can pay very different funding on different Solana venues: MSTR shows over 1,000 points of spread between venues here." |
| 2:13 | Point at *Carry vs HL* column | **Carry = Solana funding − reference funding** | "Carry vs Hyperliquid shows where Solana funding diverges most. It is before fees, slippage and liquidation risk. This is a radar, not a trade signal." |

## 5. Alerts & terminal scan — 2:25–2:55 (30 s)

| Time | On screen | Caption | Voice-over |
|---|---|---|---|
| 2:25 | Click *Alerts* | **Threshold alerts on every refresh** | "Alerts are simple editable rules on score, funding, thin-ice, carry and basis, checked on every refresh, with optional browser notifications." |
| 2:33 | Switch to terminal, run `npm run scan` (start it at 2:25 if keyless, since it takes tens of seconds) | **Same engine, headless: `npm run scan`** | "The same core module runs headless. `npm run scan` prints the riskiest markets and alert hits, ready for a cron job." |
| 2:45 | Output table and *Alerts* list | **Open source · no dependencies · MIT** | "No backend and no dependencies. It works keyless, and a CoinGecko key makes it faster." |

## End card — 2:55–3:00 (5 s)

**Thin Ice — risk radar for Solana perps**
Data by CoinGecko API · Solana RPC · Built 5 Dec 2026 with AI assistance · Not financial advice
