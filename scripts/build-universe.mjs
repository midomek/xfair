// Build public/universe.json: every xStock (Solana) that has a matching Hyperliquid trade.xyz perp and real liquidity.
// node scripts/build-universe.mjs
import fs from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ALIAS = { QQQ: 'XYZ100', SPY: 'SP500', GLD: 'GOLD', SLV: 'SILVER' }; // xStock ticker -> xyz perp name
const ctx = await (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: 'xyz' }) })).json();
const perps = ctx[0].universe.map((a, i) => ({ name: a.name.split(':')[1], vol: +ctx[1][i].dayNtlVlm, delisted: a.isDelisted }));
const perpSet = new Map(perps.filter((p) => !p.delisted).map((p) => [p.name, p]));
const want = new Set([...perpSet.keys(), ...Object.keys(ALIAS)]);
const out = [];
for (const t of want) {
  if (/^(JPY|EUR|CL|COPPER|NATGAS|URANIUM|ALUMINIUM|PLATINUM|PALLADIUM|SP500|XYZ100|GOLD|SILVER)$/.test(t) && !Object.values(ALIAS).includes(t)) continue;
  const sym = `${t}x`; let d;
  try { d = await (await fetch(`https://lite-api.jup.ag/tokens/v2/search?query=${sym}`)).json(); } catch { continue; }
  const tok = (Array.isArray(d) ? d : []).find((x) => x.symbol === sym && x.id.startsWith('Xs'));
  await sleep(350);
  if (!tok) continue;
  const perp = ALIAS[t] || t; if (!perpSet.has(perp)) continue;
  out.push({ symbol: sym, ticker: t, perp, mint: tok.id, decimals: tok.decimals, name: tok.name, liquidity: Math.round(tok.liquidity || 0), perpVol24h: Math.round(perpSet.get(perp).vol) });
}
// liquidity from Jupiter price v3 (the search endpoint's figure is incomplete)
const pv = {};
for (let i = 0; i < out.length; i += 10) {
  for (let a = 0; a < 4; a++) { await sleep(1500 * (a + 1)); const r = await fetch(`https://lite-api.jup.ag/price/v3?ids=${out.slice(i, i + 10).map((x) => x.mint).join(',')}`); if (r.ok) { Object.assign(pv, await r.json()); break; } }
}
for (const x of out) x.liquidity = Math.round(pv[x.mint]?.liquidity || 0);
out.sort((a, b) => b.liquidity - a.liquidity);
const kept = out; fs.writeFileSync("scripts/matched.json", JSON.stringify(out, null, 1));
fs.writeFileSync('public/universe.json', JSON.stringify({ built: new Date().toISOString(), minLiquidityUsd: 50000, tokens: kept }, null, 1));
console.log(`matched ${out.length}, kept ${kept.length} with >= $50k liquidity`); for (const x of kept) console.log(x.symbol.padEnd(8), x.perp.padEnd(8), x.liquidity, x.perpVol24h);
