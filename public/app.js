// xFair UI. All data comes straight from public APIs in the browser (Hyperliquid + Jupiter); no server, no keys.
import { loadUniverse, hourly, baseline, snapshot, executable, history, marketState, USDC, SIGNAL, nextOpen, reversion, expectedValue, maxProfitableSize, hedge, rthCandle, et } from './xfair.js';

const $ = (s) => document.querySelector(s);
const pct = (x, d = 2) => (x == null || Number.isNaN(x) ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)}%`);
const money = (x) => (x == null ? '–' : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${Math.round(x / 1e3)}k` : `$${x.toFixed(0)}`);
const px = (x) => (x == null ? '–' : x >= 1000 ? x.toFixed(1) : x >= 10 ? x.toFixed(2) : x.toFixed(4));
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const MIN_LIQ = 100_000; // signals only where a $500 round trip is cheap (research: thin pools cost 0.5-2 %)
let tokens = [], bases = {}, hist = {}, snap = null, sel = null, wallet = null, chart = null, research = null, alertsOn = false; const alerted = new Set();

// ---------- boot: universe, research, baselines (cached 30 min) ----------
async function boot() {
  [tokens, research] = await Promise.all([loadUniverse('./universe.json'), fetch('./research.json').then((r) => r.json())]);
  renderResearch();
  const cached = JSON.parse(store.get('xfair-bases') || 'null');
  if (cached && Date.now() - cached.t < 30 * 60e3) bases = cached.b;
  else {
    $('#boardInfo').textContent = 'computing each token’s usual token/perp ratio from the last 30 market hours…';
    for (const t of tokens) { try { const rows = await hourly(t); hist[t.mint] = rows; bases[t.mint] = baseline(rows); } catch {} }
    store.set('xfair-bases', JSON.stringify({ t: Date.now(), b: bases }));
    $('#boardInfo').textContent = 'fair = perp mark × the token’s usual token/perp ratio (median of the last 30 market hours)';
  }
  await refresh(); setInterval(refresh, 30_000);
  (async () => { for (const t of tokens) { if (!hist[t.mint]) { try { hist[t.mint] = await hourly(t); } catch {} } } renderBoard(); })();
  const first = new URLSearchParams(location.search).get('t'); select(tokens.find((t) => t.symbol.toLowerCase() === (first || '').toLowerCase()) || null, false);
}

// ---------- live ----------
async function refresh() {
  try { snap = await snapshot(tokens, bases); } catch (e) { $('#boardInfo').textContent = `live data error: ${e.message}`; return; }
  const m = snap.market; const chip = $('#market'); chip.className = `chip ${m.state}`;
  chip.querySelector('span').textContent = `${String(m.et.hour).padStart(2, '0')}:${String(m.et.minute).padStart(2, '0')} ET · ${m.label}`;
  const ex = new Set(research.excludeFromSignals);
  for (const r of snap.rows) { if (ex.has(r.symbol)) r.signal = null; else if (r.signal && (r.liquidity ?? 0) < MIN_LIQ) r.signal = 'thin'; }
  const rows = snap.rows.filter((r) => r.dev != null).sort((a, b) => Math.abs(b.dev) - Math.abs(a.dev));
  const top = rows[0];
  if (top) { $('#heroDev').textContent = pct(top.dev); $('#heroDev').className = `big ${top.dev < 0 ? 'cheap' : 'rich'}`;
    $('#heroWho').innerHTML = `<b>${top.symbol}</b> trades ${top.dev < 0 ? 'below' : 'above'} its perp-implied fair value ($${px(top.price)} vs $${px(top.fair)}) · ${m.state === 'open' ? 'market open: the gap is usually arbitraged fast' : 'market closed: this is when gaps appear'}`; }
  $('#hN').textContent = rows.length; $('#hSig').textContent = snap.rows.filter((r) => r.signal === 'cheap' || r.signal === 'rich').length; $('#hUpd').textContent = new Date(snap.at).toLocaleTimeString();
  renderBoard(); if (sel) renderDetailHead(); checkAlerts();
}
/** Perp close at the last regular-session close (the 15:00-16:00 ET candle). */
// fair value (token units ~ stock units) vs the last regular-session stock price: the move the perps price in for the open
function impliedOpen(r) { return r.fair && r.stockLast ? r.fair / r.stockLast - 1 : null; }
/** Hours since the last regular-session close (16:00 ET), i.e. how long the stock price has been frozen. */
function hoursSinceClose() { let t = Math.floor(Date.now() / 60e3) * 60e3; for (let i = 0; i < 10 * 1440; i++, t -= 60e3) { const e = et(t); if (e.hour === 16 && e.minute === 0 && rthCandle(t - 3600e3)) return (Date.now() - t) / 3600e3; } return null; }
function dot(r) { const w = Math.min(50, Math.abs(r.dev ?? 0) / 0.03 * 50); return `<span class="devbar"><i style="${(r.dev ?? 0) < 0 ? `right:50%;width:${w}%;background:var(--cheap)` : `left:50%;width:${w}%;background:var(--rich)`}"></i></span>`; }
function renderBoard() {
  const rows = snap.rows.slice().sort((a, b) => (b.liquidity || 0) - (a.liquidity || 0));
  $('#rows').innerHTML = rows.map((r) => `<tr data-m="${r.mint}" class="${sel?.mint === r.mint ? 'sel' : ''}">
    <td class="tok"><b>${r.symbol}</b><span>perp ${r.perp}</span></td>
    <td class="r">$${px(r.price)}</td><td class="r">$${px(r.fair)}</td>
    <td class="r ${r.dev < 0 ? 'cheap' : 'rich'}">${pct(r.dev)} ${dot(r)}</td>
    <td>${r.signal ? `<span class="sig ${r.signal}" title="${r.signal === 'thin' ? 'deviation ≥1.5% but liquidity under $100k: costs would eat it' : ''}">${r.signal === 'thin' ? 'thin pool' : r.signal}</span>` : ''}</td>
    <td class="r ${(impliedOpen(r) ?? 0) < 0 ? 'rich' : 'cheap'}">${snap.market.state === 'closed' ? pct(impliedOpen(r)) : '–'}</td>
    <td class="r">${r.funding == null ? '–' : pct(r.funding, 4)}</td><td class="r">${money(r.liquidity)}</td>
    <td class="r"><button class="ghost">Open</button></td></tr>`).join('');
  $('#rows').querySelectorAll('tr').forEach((tr) => tr.onclick = () => select(tokens.find((t) => t.mint === tr.dataset.m)));
}

// ---------- token detail ----------
async function select(t, scroll = true) {
  if (!t) return; sel = t; $('#detail').hidden = false; $('#quantBox').innerHTML = '<span class="muted">computing…</span>'; renderBoard(); renderDetailHead();
  if (scroll) $('#detail').scrollIntoView({ behavior: 'smooth' });
  history_: { if (!hist[t.mint]) { try { hist[t.mint] = await hourly(t); } catch { break history_; } } drawChart(t); }
  requote();
}
function renderDetailHead() {
  const r = snap?.rows.find((x) => x.mint === sel.mint); if (!r) return;
  $('#dTitle').textContent = `${r.symbol} · ${pct(r.dev)} vs fair`;
  $('#dSub').innerHTML = `price $${px(r.price)} · perp ${r.perp} mark $${px(r.perpMark)} · usual ratio ${r.base?.toFixed(5) ?? '–'} · fair $${px(r.fair)}${r.stockLast ? ` · last stock print $${px(r.stockLast)}` : ''}`;
}
function drawChart(t) {
  const h = history(hist[t.mint], 7).filter((x) => x.fair);
  const labels = h.map((x) => new Date(x.t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric' }));
  const shade = { id: 'shade', beforeDatasetsDraw(c) { const { ctx, chartArea: a, scales: { x } } = c; ctx.save(); ctx.fillStyle = '#ffffff0a';
    h.forEach((p, i) => { if (!p.rth) { const x0 = x.getPixelForValue(i) - (x.getPixelForValue(1) - x.getPixelForValue(0)) / 2; ctx.fillRect(x0, a.top, x.getPixelForValue(1) - x.getPixelForValue(0) + 0.5, a.bottom - a.top); } }); ctx.restore(); } };
  chart?.destroy();
  chart = new Chart($('#chart'), { type: 'line', data: { labels, datasets: [
    { label: `${t.symbol} (Jupiter)`, data: h.map((x) => x.token), borderColor: '#2ee6a6', borderWidth: 1.6, pointRadius: 0, tension: 0.15 },
    { label: 'fair value (perp × usual ratio)', data: h.map((x) => x.fair), borderColor: '#8a97b2', borderDash: [4, 3], borderWidth: 1.3, pointRadius: 0, tension: 0.15 }] },
    options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { labels: { color: '#8a97b2', boxWidth: 12 } }, tooltip: { callbacks: { afterBody: (it) => `deviation ${pct(h[it[0].dataIndex].dev)}` } } },
      scales: { x: { ticks: { color: '#5d6a85', maxTicksLimit: 8 }, grid: { color: '#1c274055' } }, y: { ticks: { color: '#5d6a85' }, grid: { color: '#1c274055' } } } }, plugins: [shade] });
  const closed = h.filter((x) => !x.rth && x.dev != null); const worst = closed.reduce((a, x) => (x.dev < a ? x.dev : a), 0);
  $('#dStat').textContent = closed.length ? `Off-hours this week: ${closed.length} hours, average deviation ${pct(closed.reduce((a, x) => a + x.dev, 0) / closed.length)}, largest discount ${pct(worst)}.` : '';
}
async function requote() {
  if (!sel) return; const usd = Math.max(10, Math.min(5000, +$('#size').value || 500));
  $('#execBox').innerHTML = '<span class="muted">quoting…</span>';
  try {
    const e = await executable(sel, usd); const r = snap.rows.find((x) => x.mint === sel.mint); sel._exec = e;
    if (!e) { $('#execBox').innerHTML = '<span class="neg">No Jupiter route.</span>'; return; }
    const bd = r?.fair ? e.buyPx / r.fair - 1 : null, sd = r?.fair ? e.sellPx / r.fair - 1 : null;
    $('#execBox').innerHTML = `<span>Buy price for ${usd} USDC</span><b>$${px(e.buyPx)}</b><span>vs fair</span><b class="${bd < 0 ? 'cheap' : 'rich'}">${pct(bd)}</b>
      <span>Sell price</span><b>$${px(e.sellPx)}</b><span>vs fair</span><b class="${sd < 0 ? 'cheap' : 'rich'}">${pct(sd)}</b>
      <span>Round-trip cost</span><b class="${e.roundTrip > 0.006 ? 'warnc' : ''}">${pct(e.roundTrip)}</b><span>Route</span><b>${e.route || '–'}</b>`;
    setBuy(); renderQuant();
  } catch (err) { $('#execBox').innerHTML = `<span class="neg">${err.message}</span>`; }
}
$('#requote').onclick = requote; $('#size').onchange = requote;

// ---------- quant view ----------
function renderQuant(extra = '') {
  const r = snap?.rows.find((x) => x.mint === sel?.mint); if (!r) return; const e = sel._exec;
  const h = hist[sel.mint] ? history(hist[sel.mint], 25) : []; const rv = reversion(h);
  const hto = (nextOpen() - Date.now()) / 3600e3; const mkt = snap.market.state;
  const devExec = e && r.fair ? e.buyPx / r.fair - 1 : r.dev;
  const ev = expectedValue({ dev: devExec, roundTrip: e?.roundTrip, halfLifeH: rv?.halfLifeH, hoursToOpen: mkt === 'closed' ? hto : 0.5 });
  const io = impliedOpen(r); const age = mkt === 'closed' ? hoursSinceClose() : 0; const hg = hedge({ fundingPerHour: r.funding, hoursToOpen: hto });
  const cell = (k, v, sub, c = '') => `<div><span>${k}</span><b class="${c}">${v}</b><i>${sub}</i></div>`;
  $('#quantBox').innerHTML =
    cell('Half-life of a gap', rv ? (rv.halfLifeH === Infinity ? 'no reversion' : rv.halfLifeH < 1 ? `${Math.round(rv.halfLifeH * 60)} min` : `${rv.halfLifeH.toFixed(1)} h`) : '–', rv ? `φ = ${rv.phi.toFixed(2)} · ${rv.n} closed-hour pairs` : 'not enough closed-hour data') +
    cell('Expected value now', ev ? pct(ev.ev) : '–', ev ? `closes ${pct(ev.expectedReversion)} of a ${pct(devExec)} gap, minus ${pct(e?.roundTrip)} round trip` : 'needs a quote and a half-life', ev ? (ev.ev > 0 ? 'cheap' : 'rich') : '') +
    cell('Perps imply for the open', mkt === 'closed' ? pct(io) : 'market open', mkt === 'closed' ? `fair value vs the last ${sel.symbol.replace(/x$/, '')} price $${px(r.stockLast)} · opens in ${hto.toFixed(1)} h` : 'live stock price trades now', (io ?? 0) < 0 ? 'rich' : 'cheap') +
    cell('Stock price frozen for', mkt === 'closed' && age != null ? `${age.toFixed(1)} h` : 'live', mkt === 'closed' ? `a close-based oracle still says $${px(r.stockLast)}; the perps say ${pct(io)}` : 'regular session: the stock trades') +
    cell('Hedged version', hg ? pct(hg.fundingToOpen, 3) : '–', 'buy token + short the same notional of the perp: funding until the open (positive = paid to you)') +
    cell('Round trip at your size', e ? pct(e.roundTrip) : '–', e ? `${e.usd} USDC via ${e.route || 'Jupiter'}` : '') + extra;
}
$('#maxBtn').onclick = async () => {
  const r = snap?.rows.find((x) => x.mint === sel?.mint); if (!r?.fair) return; $('#maxBtn').disabled = true; $('#maxBtn').textContent = 'probing quotes…';
  try { const m = await maxProfitableSize(sel, r.fair);
    renderQuant(`<div><span>Max profitable size</span><b class="${m.best ? 'cheap' : ''}">${m.best ? `$${m.best.toLocaleString()}` : 'none now'}</b><i>${m.pts.map((q) => `$${q.usd}: ${pct(q.gain)}`).join(' · ')}</i></div>`);
  } finally { $('#maxBtn').disabled = false; $('#maxBtn').textContent = 'Find max profitable size'; }
};

// ---------- wallet + buy ----------
const provider = () => window.phantom?.solana || (window.solana?.isPhantom ? window.solana : null);
function setBuy() { const b = $('#buyBtn'); b.disabled = !wallet || !sel?._exec; b.textContent = wallet ? `Buy ${sel?.symbol ?? ''} with ${$('#size').value} USDC` : 'Connect Phantom to buy'; }
$('#connect').onclick = async () => { const p = provider(); if (!p) { modal('Phantom not found', '<p>Install the Phantom wallet extension from phantom.com, then reload.</p>'); return; } const r = await p.connect(); wallet = r.publicKey.toString(); $('#connect').textContent = `${wallet.slice(0, 4)}…${wallet.slice(-4)}`; setBuy(); };
function modal(title, body, onConfirm) {
  $('#mtitle').textContent = title; $('#mbody').innerHTML = body; $('#modal').hidden = false; $('#mconfirm').hidden = !onConfirm;
  $('#mconfirm').onclick = async () => { $('#mconfirm').disabled = true; try { await onConfirm(); } catch (e) { $('#mbody').insertAdjacentHTML('beforeend', `<p class="neg">${e.message}</p>`); } finally { $('#mconfirm').disabled = false; } };
}
$('#mcancel').onclick = $('#mx').onclick = () => { $('#modal').hidden = true; };
$('#buyBtn').onclick = () => {
  const e = sel._exec, r = snap.rows.find((x) => x.mint === sel.mint), m = marketState();
  modal(`Buy ${sel.symbol}`, `<div class="kv"><span>You pay</span><b>${e.usd} USDC</b><span>Effective price</span><b>$${px(e.buyPx)}</b><span>Fair value now</span><b>$${px(r.fair)}</b>
    <span>Price vs fair</span><b class="${e.buyPx < r.fair ? 'cheap' : 'rich'}">${pct(e.buyPx / r.fair - 1)}</b><span>Round trip</span><b>${pct(e.roundTrip)}</b><span>US market</span><b>${m.label}</b></div>
    <p class="muted small">In our research the gap closed by the first hour of the next session on average, but not always, and it fades within minutes. There is no automatic exit. Research tool, not advice.</p>`, async () => {
    const sw = await (await fetch('https://lite-api.jup.ag/swap/v1/swap', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: e.quote, userPublicKey: wallet, dynamicComputeUnitLimit: true }) })).json();
    if (!sw.swapTransaction) throw new Error(sw.error || 'Jupiter returned no transaction');
    const tx = solanaWeb3.VersionedTransaction.deserialize(Uint8Array.from(atob(sw.swapTransaction), (c) => c.charCodeAt(0)));
    const { signature } = await provider().signAndSendTransaction(tx);
    $('#mbody').innerHTML = `<p>Sent. <a href="https://solscan.io/tx/${signature}" target="_blank" rel="noopener">View on Solscan ↗</a></p>`; $('#mconfirm').hidden = true;
  });
};

// ---------- alerts ----------
$('#alerts').onclick = async () => {
  if (!alertsOn && 'Notification' in window && Notification.permission !== 'granted') await Notification.requestPermission();
  alertsOn = !alertsOn && 'Notification' in window && Notification.permission === 'granted'; $('#alerts').textContent = alertsOn ? '🔔 Alerts on' : '🔔 Alerts off';
};
function checkAlerts() {
  if (!alertsOn || !snap) return;
  for (const r of snap.rows) if ((r.signal === 'cheap' || r.signal === 'rich') && !alerted.has(r.mint + r.signal)) { alerted.add(r.mint + r.signal); new Notification(`xFair: ${r.symbol} ${r.signal}`, { body: `${pct(r.dev)} vs perp-implied fair value ($${px(r.price)} vs $${px(r.fair)})` }); }
}

// ---------- forward paper log (exported from the server by scripts/export-paperlog.mjs) ----------
async function renderPaper() {
  let pl; try { pl = await (await fetch('./paperlog.json', { cache: 'no-store' })).json(); } catch { return; }
  const pc = (x) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`), s = pl.summary;
  $('#paper-cards').innerHTML = [
    ['Closed trades', s.closed, `${s.open} open · updated ${pl.updated.slice(0, 10)}`],
    ['Mean net per trade', pc(s.meanNet), 'all closed trades'],
    ['Clean trades only', pc(s.cleanMeanNet), `${s.cleanClosed} trade(s) without a data flag`],
    ['Sample size', s.closed < 20 ? 'too small' : 'growing', 'a forward log needs months; judge it later'],
  ].map(([l, v, n]) => `<div class="card"><p class="lbl">${l}</p><p class="v">${v}</p><p class="muted small">${n}</p></div>`).join('');
  $('#paperTable').innerHTML = `<ul>${pl.trades.map((t) => `<li><b>${t.sym}</b> opened ${t.opened.slice(0, 16).replace('T', ' ')} UTC at ${pc(t.devAtSignal)} vs fair → ${t.net == null ? 'open' : `closed ${t.closed.slice(0, 16).replace('T', ' ')} UTC, <b>${pc(t.net)}</b> net`}${t.flagged ? ' <span class="muted">(flagged: entered before our 5% data-artifact guard existed; shown, but excluded from the clean figure)</span>' : ''}</li>`).join('')}</ul><p class="muted small">Three trades prove nothing yet. We publish every trade, including the flagged ones, so the log can be checked as it grows.</p>`;
}
renderPaper();

// ---------- research + api ----------
function renderResearch() {
  $('#research-cards').innerHTML = research.cards.map((c) => `<div class="card"><p class="lbl">${c.label}</p><p class="v">${c.value}</p><p class="muted small">${c.note}</p></div>`).join('');
  $('#researchNotes').innerHTML = `<p>${research.summary}</p><ul>${research.notes.map((n) => `<li>${n}</li>`).join('')}</ul>`;
}
$('#dump').onclick = () => { if (!snap) return; const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(snap, null, 1)], { type: 'application/json' })); a.download = `xfair-${new Date(snap.at).toISOString().slice(0, 16)}.json`; a.click(); };

boot();
