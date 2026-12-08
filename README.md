# xFair: a 24/7 fair price for tokenized stocks on Solana

**Live:** https://midomek.github.io/xfair/ · **Demo video:** https://youtu.be/DXEPkHfu6Kg

Built for the Solana Perps & Prediction Markets Hackathon, Dec 2026.

From Friday 4 pm to Monday 9:30 am, tokenized stocks such as NVDAx, TSLAx and SPYx keep trading on Solana, but there is no reliable reference price:
- stock oracles freeze at the last close;
- many pools are thin.

Hyperliquid's trade.xyz stock perps trade all weekend. **xFair** turns those perps into a live **fair value** for every token. It then:
- shows where each token trades **cheap** or **rich**;
- checks the gap against a **real executable Jupiter quote**;
- lets you buy with one Phantom signature.

Everything runs in the browser from public APIs: no server, no keys and no custody.

## How the fair value works

```
fair value = Hyperliquid perp mark  ×  the token's usual token/perp ratio
usual ratio = median of (token close / perp close) over the last 30 regular-session hours
deviation  = Jupiter price / fair value − 1
```

The usual ratio absorbs each token's structural premium: dividend multipliers, and QQQx priced against the XYZ100 index perp. What is left is the off-hours mispricing.

A token is flagged **cheap** or **rich** only when all of these hold:
- the US market is closed;
- the deviation is ≥ 1.5%;
- the pool has at least $100k of liquidity.

Thinner pools are labelled *thin pool*, because trading costs would eat the gap.

## Quant view: what a gap is actually worth

For any token, xFair shows six numbers:

| Number | What it is |
|---|---|
| **Half-life of a gap** | AR(1) fit of the hourly deviation over closed-market hours of the last 25 days: dev(t+1) = a + φ·dev(t), half-life = ln 0.5 / ln φ. Typical result: 20–60 minutes. |
| **Expected value now** | The share of today's executable deviation that this half-life closes before the next open, minus the real round trip at your size. |
| **Max profitable size** | Real Jupiter quotes are probed at growing sizes until price impact eats the gap. Example: on a thin pool, a "−2.4% cheap" token costs 37% to round-trip at $500, and xFair says so. |
| **Perps imply for the open** | Fair value vs the last regular-session stock price: the move the market is already pricing in for Monday. |
| **Stock price frozen for** | Hours since the close. This is what a close-based oracle would still report. |
| **Hedged version** | Buy the token and short the same notional of the perp. The column shows the perp funding you pay or receive until the open, because weekend funding on stock perps is often positive for shorts. |

## Does the gap close? Honest research

We tested this on 19 xStocks from May to Dec 2026.

**Method:**
- The rule was fixed before testing.
- Data was split by time: one discovery period and two later test periods.
- Real costs were included.
- A random-entry control was used.

**Results:**

| | Result |
|---|---|
| Token converges to the perp (hedged), signal → first hour of the next session | **+1.2 to +1.5%** |
| Net per trade after a 0.6% round trip, two test periods | **+0.95% / +1.33%** (n = 25 / 33) |
| Random entry, same hours | −0.5% |
| Decay | +0.93% at the signal, +0.51% 5 min later, about 0 after 30 min |

**Where it does not work:**
- weeknights;
- quick 30–60 min exits;
- Base (Coinbase) stock tokens;
- thin Backpack tokens;
- resting limit orders.

**Data traps we found and avoided:**
- GeckoTerminal's USD-converted pool prices carry about ±0.6% noise and occasional fake 5% dips.
- Jupiter's 1-minute data shows a fake ~10% Friday-evening dip in STRCx every week.

So xFair uses Jupiter quotes and prices, and excludes STRCx, AVGOx and INTCx from signals.

**Forward paper log:** the same rule runs on our server and every trade is published on the site (section *Paper log*, data in `public/paperlog.json`, exported with `scripts/export-paperlog.mjs`). First weekend: 3 trades, all positive (+3.19%, +1.47%, +2.48% net). Two of them are flagged because they were entered before our 5% data-artifact guard existed. Three trades prove nothing yet.

Signals have also become rarer as pools deepened: from about 14 a week in summer 2026 to about 3 a week now. A forward paper-trading log started on 5 Dec 2026. Treat the edge as real but thin.

## Use it in your own app

```js
import { loadUniverse, hourly, baseline, snapshot, executable } from 'https://midomek.github.io/xfair/xfair.js';

const tokens = await loadUniverse('https://midomek.github.io/xfair/universe.json');
const bases = {};
for (const t of tokens) bases[t.mint] = baseline(await hourly(t));
const s = await snapshot(tokens, bases);          // rows: price, fair, dev, signal, perpMark, funding, liquidity
const q = await executable(tokens[0], 500);       // real Jupiter buy/sell quotes and round-trip cost
```

**Who it is for:**
- **Lenders and perp venues** that take xStocks as collateral, so they can mark them off-hours instead of trusting a frozen close.
- **Market makers and arbitrage bots**, who get a 24/7 reference to quote around.
- **Traders**, who see the real executable price, not just a chart print.

## Data sources

All are public and need no keys.

| Source | Used for |
|---|---|
| Hyperliquid `info` API: `metaAndAssetCtxs` (dex `xyz`) and `candleSnapshot` | perp marks, funding and hourly closes |
| Jupiter `price/v3` | token price and liquidity |
| Jupiter `swap/v1/quote` and `swap/v1/swap` | executable prices and one-click swaps |
| Jupiter `datapi` charts | hourly token closes |

`scripts/build-universe.mjs` matches xStocks to trade.xyz perps.

## Run locally

```bash
python -m http.server -d public 8791   # then open http://localhost:8791
```

## Limits

- Prices are indicative, and the edge is thin.
- There is no automatic exit.
- This is a research tool, not financial advice.

MIT licence.
