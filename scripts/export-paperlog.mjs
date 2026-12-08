// Builds public/paperlog.json from the forward paper-trading log of the same rule (HC-XP) that runs on our server.
// Usage: node scripts/export-paperlog.mjs <path to trades.jsonl>   (copied from the server's data/xpgap/trades.jsonl)
// Paper only: $500 per trade, real Jupiter quotes at entry and exit, net of the round trip.
import fs from 'node:fs';
const src = process.argv[2]; if (!src) { console.log('usage: node scripts/export-paperlog.mjs <trades.jsonl>'); process.exit(1); }
const L = fs.readFileSync(src, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const opens = new Map(L.filter((x) => x.k === 'open').map((x) => [x.sym + '|' + x.t, x]));
const notes = L.filter((x) => x.k === 'note').map((x) => x.text);
const trades = [];
for (const o of opens.values()) {
  const c = L.find((x) => x.k === 'close' && x.sym === o.sym && x.openT === o.t);
  // entries opened before the 5 % data-artifact guard existed (signal deviation beyond 5 %) are shown but flagged
  const flagged = Math.abs(o.dev) > 0.05;
  trades.push({ sym: o.sym, opened: new Date(o.t).toISOString(), closed: c ? new Date(c.t).toISOString() : null, devAtSignal: +o.dev.toFixed(4), net: c ? +c.net.toFixed(4) : null, weekend: !!o.weekend, flagged });
}
trades.sort((a, b) => a.opened.localeCompare(b.opened));
const done = trades.filter((t) => t.net != null), clean = done.filter((t) => !t.flagged);
const mean = (a) => (a.length ? a.reduce((s, t) => s + t.net, 0) / a.length : null);
const out = { updated: new Date().toISOString(), sizeUsd: 500, trades, summary: { closed: done.length, meanNet: mean(done), cleanClosed: clean.length, cleanMeanNet: mean(clean), open: trades.length - done.length }, notes };
fs.writeFileSync('public/paperlog.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.summary));
