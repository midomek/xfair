// xFair core: a perp-implied fair value for tokenized stocks on Solana, 24/7. Browser and Node (fetch only, no keys).
//   import { loadUniverse, snapshot, history, executable, marketState } from './xfair.js'
// Fair value of a token = Hyperliquid trade.xyz perp mark x the token's usual token/perp ratio (median over the last
// 30 regular-session hours). The ratio absorbs the token's structural premium (e.g. dividend multiplier, QQQx vs the
// XYZ100 index perp); what is left is the off-hours deviation that our research found tends to close by the next session.
const HL = 'https://api.hyperliquid.xyz/info';
const JUP = 'https://lite-api.jup.ag';
const DATAPI = 'https://datapi.jup.ag/v2/charts';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const BASE_HOURS = 30;
export const SIGNAL = 0.015; // research threshold (see README): |deviation| >= 1.5 % while the stock market is closed
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : null; };

async function hl(body) { const r = await fetch(HL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`Hyperliquid HTTP ${r.status}`); return r.json(); }
async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return await r.json(); if (r.status !== 429) throw new Error(`HTTP ${r.status}`); } catch (e) { if (i === tries - 1) throw e; } await sleep(800 * (i + 1)); }
  throw new Error(`rate limited: ${url}`);
}

// ---------- US market calendar (NYSE) ----------
const HOLIDAYS = new Set(['2025-07-04', '2025-09-01', '2025-11-27', '2025-12-25', '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31']);
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
export function et(ms) { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour % 24, minute: +p.minute, wd: p.weekday }; }
const tradingDay = (e) => !['Sat', 'Sun'].includes(e.wd) && !HOLIDAYS.has(e.date);
/** Hourly candle that starts at `ms` lies fully inside the regular session (10:00-16:00 ET candles). */
export const rthCandle = (ms) => { const e = et(ms); return tradingDay(e) && e.hour >= 10 && e.hour <= 15; };
export function marketState(ms = Date.now()) {
  const e = et(ms), mins = e.hour * 60 + e.minute;
  if (!tradingDay(e)) return { state: 'closed', label: ['Sat', 'Sun'].includes(e.wd) ? 'weekend' : 'holiday', et: e };
  if (mins >= 570 && mins < 960) return { state: 'open', label: 'regular session', et: e };
  if (mins >= 240 && mins < 570) return { state: 'closed', label: 'pre-market', et: e };
  if (mins >= 960 && mins < 1200) return { state: 'closed', label: 'after-hours', et: e };
  return { state: 'closed', label: 'overnight', et: e };
}

// ---------- data ----------
export async function loadUniverse(url = './universe.json') { return (await getJson(url)).tokens; }
export async function perpContexts() {
  const d = await hl({ type: 'metaAndAssetCtxs', dex: 'xyz' }); const out = {};
  d[0].universe.forEach((a, i) => { const c = d[1][i]; out[a.name.split(':')[1]] = { mark: +c.markPx, oracle: +c.oraclePx, mid: +c.midPx || +c.markPx, funding: +c.funding, oi: +c.openInterest * +c.markPx, vol24h: +c.dayNtlVlm, prevDay: +c.prevDayPx }; });
  return out;
}
export async function tokenPrices(mints) {
  const out = {};
  for (let i = 0; i < mints.length; i += 10) { Object.assign(out, await getJson(`${JUP}/price/v3?ids=${mints.slice(i, i + 10).join(',')}`)); await sleep(250); }
  return out; // mint -> { usdPrice, liquidity, stockData: { price } }
}
/** Hourly closes of token and perp, aligned on candle start (ms). */
export async function hourly(token, hours = 600) {
  const now = Date.now();
  const [tk, pp] = await Promise.all([
    getJson(`${DATAPI}/${token.mint}?interval=1_HOUR&to=${now}&candles=${hours}&type=price&quote=usd`),
    hl({ type: 'candleSnapshot', req: { coin: `xyz:${token.perp}`, interval: '1h', startTime: now - hours * 3600e3, endTime: now } }),
  ]);
  const p = new Map((pp || []).map((c) => [c.t, +c.c]));
  return (tk.candles || []).filter((c) => c.close > 0 && p.has(c.time * 1000)).map((c) => ({ t: c.time * 1000, token: c.close, perp: p.get(c.time * 1000), vol: c.volume }));
}
/** Usual token/perp ratio: median over the last 30 regular-session hours that ended before `beforeMs`. */
export function baseline(rows, beforeMs = Infinity) {
  const r = rows.filter((x) => x.t + 3600e3 <= beforeMs && rthCandle(x.t)).slice(-BASE_HOURS).map((x) => x.token / x.perp);
  return r.length >= 15 ? median(r) : null;
}
/** Live snapshot for the whole universe: price, perp, fair value, deviation, signal. `bases` maps mint -> ratio. */
export async function snapshot(tokens, bases) {
  const [ctx, px] = await Promise.all([perpContexts(), tokenPrices(tokens.map((t) => t.mint))]);
  const m = marketState();
  return { at: Date.now(), market: m, rows: tokens.map((t) => {
    const p = px[t.mint], c = ctx[t.perp], b = bases[t.mint];
    const price = p?.usdPrice ?? null, fair = c && b ? c.mark * b : null, dev = price && fair ? price / fair - 1 : null;
    const signal = m.state === 'closed' && dev != null ? (dev <= -SIGNAL ? 'cheap' : dev >= SIGNAL ? 'rich' : null) : null;
    return { ...t, price, liquidity: p?.liquidity ?? null, stockLast: p?.stockData?.price ?? null, stockUpdatedAt: p?.stockData?.updatedAt ? Date.parse(p.stockData.updatedAt) : null, perpMark: c?.mark ?? null, perpOracle: c?.oracle ?? null, funding: c?.funding ?? null, perpVol24h: c?.vol24h ?? null, base: b ?? null, fair, dev, signal };
  }) };
}
/** Executable prices for a size in USDC: real Jupiter buy and sell quotes, and the round-trip cost. */
export async function executable(token, usd = 500) {
  const amt = Math.round(usd * 1e6);
  const buy = await getJson(`${JUP}/swap/v1/quote?inputMint=${USDC}&outputMint=${token.mint}&amount=${amt}&slippageBps=100`);
  const units = +buy.outAmount; if (!units) return null; const dec = token.decimals ?? 8;
  const sell = await getJson(`${JUP}/swap/v1/quote?inputMint=${token.mint}&outputMint=${USDC}&amount=${units}&slippageBps=100`);
  const qty = units / 10 ** dec, back = +sell.outAmount / 1e6;
  return { usd, buyPx: usd / qty, sellPx: back / qty, roundTrip: 1 - back / usd, impact: +buy.priceImpactPct || 0, route: (buy.routePlan || []).map((r) => r.swapInfo?.label).join(' > '), quote: buy };
}
/** Past week: token vs perp-implied fair value per hour, using a rolling baseline (no look-ahead). */
export function history(rows, days = 7) {
  const from = Date.now() - days * 86400e3;
  return rows.filter((r) => r.t >= from).map((r) => { const b = baseline(rows, r.t); return { t: r.t, token: r.token, fair: b ? r.perp * b : null, dev: b ? r.token / (r.perp * b) - 1 : null, rth: rthCandle(r.t) }; });
}

// ---------- quant layer ----------
/** Next US regular-session open (9:30 ET) after `ms`, as a timestamp. */
export function nextOpen(ms = Date.now()) {
  let t = Math.ceil(ms / 60e3) * 60e3;
  for (let i = 0; i < 6 * 24 * 60; i++, t += 60e3) { const e = et(t); if (tradingDay(e) && e.hour === 9 && e.minute === 30) return t; }
  return null;
}
/** Mean reversion of the deviation during closed hours: AR(1) fit dev[t+1] = a + phi*dev[t] on consecutive closed hours.
 *  Returns { phi, halfLifeH, n } (half-life in hours) or null. */
export function reversion(hist) {
  const xs = [], ys = [];
  for (let i = 1; i < hist.length; i++) { const p = hist[i - 1], c = hist[i];
    if (p.dev == null || c.dev == null || p.rth || c.rth || c.t - p.t !== 3600e3) continue; xs.push(p.dev); ys.push(c.dev); }
  if (xs.length < 20) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const phi = sxx ? sxy / sxx : null; if (phi == null) return null;
  const halfLifeH = phi > 0 && phi < 1 ? Math.log(0.5) / Math.log(phi) : phi <= 0 ? 0.5 : Infinity;
  return { phi, halfLifeH, n: xs.length };
}
/** Expected value of buying now and selling at the next open, under the fitted reversion, after the real round trip. */
export function expectedValue({ dev, roundTrip, halfLifeH, hoursToOpen }) {
  if (dev == null || roundTrip == null || halfLifeH == null || hoursToOpen == null) return null;
  const closedShare = halfLifeH === Infinity ? 0 : 1 - Math.pow(0.5, hoursToOpen / Math.max(halfLifeH, 0.1));
  return { expectedReversion: -dev * closedShare, ev: -dev * closedShare - roundTrip, closedShare };
}
/** Largest order (USDC) at which the token is still cheap enough vs fair to cover the exit: probes real Jupiter quotes. */
export async function maxProfitableSize(token, fair, sizes = [250, 500, 1000, 2500, 5000, 10000, 25000]) {
  const pts = []; let best = 0;
  for (const usd of sizes) {
    let e; try { e = await executable(token, usd); } catch { break; } if (!e) break;
    const gain = fair * (1 - e.roundTrip / 2) / e.buyPx - 1; pts.push({ usd, buyPx: e.buyPx, roundTrip: e.roundTrip, gain });
    if (gain > 0) best = usd; else break;
    await sleep(350);
  }
  return { best, pts };
}
/** Hedge: buy the token on Jupiter, short the same notional of the perp on Hyperliquid until the next open. */
export function hedge({ fundingPerHour, hoursToOpen }) {
  if (fundingPerHour == null || hoursToOpen == null) return null;
  return { fundingToOpen: fundingPerHour * hoursToOpen }; // positive = the short receives funding
}
