/* =========================================================
 * 股票帳 v2 — PWA + Firebase
 * 畫面與計算沿用舊版 GAS；資料改存 Firestore（離線可用、自動同步）
 * ========================================================= */
import * as St from './store.js';
import { TYPES, DEF, isSell, isEtf, isBondEtf, calcFees, compute, retOf } from './calc.js';
import { readImportFile, buildImportText, excelPnlPicks, backupJson, download } from './io.js';

const $ = s => document.querySelector(s);
const F = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num2 = n => (n == null || isNaN(n)) ? '' : Number(Number(n).toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 });
const int = n => (n == null || isNaN(n)) ? '' : Math.round(n).toLocaleString('en-US');
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const pnlCls = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const signed = n => (n > 0 ? '+' : '') + int(n);
const pct = r => r == null || !isFinite(r) ? '–' : (r > 0 ? '+' : '') + (r * 100).toFixed(2) + '%';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const FMT = { int, signed, pct: v => pct(v) };
const counter = (v, fmt) => `<span data-count="${v}" data-fmt="${fmt}">${FMT[fmt](v)}</span>`;

const S = {
  trades: [], settings: { ...DEF }, calc: { rows: [], pos: {} },
  view: localStorage.getItem('stockapp:view') || 'overview',
  f: { month: null, code: '', type: '' },
  rep: { year: null, metric: 'pnl' },
  cum: { range: 'all' }, sel: null,
  editing: null, feeTouched: false, autoName: '', importRows: null, lastDate: null, flashId: null,
  anim: true,
};

let toastTimer;
function toast(msg, err) {
  const t = $('#toast'); t.hidden = true; void t.offsetWidth;
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, err ? 5000 : 2200);
}

/* ---------- 資料 ---------- */
function refresh() {
  S.trades = St.all('trades');
  S.settings = { ...DEF, ...(St.get('settings', 'main') || {}) };
  delete S.settings.id; delete S.settings.createdAt; delete S.settings.updatedAt;
  S.calc = compute(S.trades, S.settings.method);
  updateSync();
  scheduleRender();
}
function updateSync() {
  const el = $('#sync'), st = St.status;
  const k = st.mode === 'local' ? 'off' : !st.online ? 'off' : st.pending ? 'pending' : 'ok';
  el.className = 'sync ' + k;
  el.title = st.mode === 'local' ? '本機模式（資料只存在這台裝置）' : !st.online ? '離線中：記帳會先存在手機，連線後自動上傳' : st.pending ? '同步中…' : '已同步到雲端';
}
const tradeFields = t => ({ date: t.date, code: t.code, name: t.name, type: t.type, price: t.price, qty: t.qty, fee: t.fee, tax: t.tax, note: t.note, pnlManual: t.pnlManual });
function addTrades(list) {
  const base = Date.now();
  St.bulk(list.map((t, i) => ({ type: 'put', c: 'trades', obj: { ...tradeFields(t), seq: base + i / 1000 } })));
}
function updateTrade(old, t) { return St.put('trades', { ...old, ...tradeFields(t) }); }
function deleteTrade(id) { St.remove('trades', id); }
function saveSettings(s) { St.put('settings', { ...(St.get('settings', 'main') || {}), ...s, id: 'main' }); }

/* ---------- 繪製 ---------- */
let rafId = 0;
function scheduleRender() { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; render(); }); }
function go(view) {
  S.view = view; S.anim = true; S.flashId = null; localStorage.setItem('stockapp:view', view);
  render(); window.scrollTo({ top: 0 });
}
function render() {
  if (!St.status.ready) { $('#main').innerHTML = skeleton(); return; }
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.view === S.view));
  moveInk();
  const m = $('#main');
  const html = S.view === 'overview' ? viewOverview() : S.view === 'records' ? viewRecords() : S.view === 'report' ? viewReport()
    : S.view === 'hold' ? viewHold() : viewSettings();
  m.className = (S.anim && !reduced() ? 'anim ' : '') + S.view;
  m.innerHTML = html;
  if (S.view === 'overview') bindCum();
  if (S.view === 'report') bindChart();
  if (S.view === 'hold') bindHold();
  if (S.anim && !reduced()) countUp(m);
  if (S.flashId) { const r = m.querySelectorAll(`[data-row="${CSS.escape(S.flashId)}"]`); if (r.length) { r.forEach(x => x.classList.add('flash')); S.flashId = null; } }
  S.anim = false;
}
function skeleton() {
  return `<div class="sk" style="height:118px;margin-bottom:16px"></div>
    <div class="tiles">${'<div class="sk" style="height:76px"></div>'.repeat(4)}</div>
    <div class="sk" style="height:260px"></div>`;
}
function countUp(root) {
  root.querySelectorAll('[data-count]').forEach(el => {
    const to = Number(el.dataset.count), fmt = FMT[el.dataset.fmt] || int;
    if (!to || !isFinite(to)) return;
    const t0 = performance.now(), dur = 900;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(p < 1 ? to * e : to);
      if (p < 1) requestAnimationFrame(step);
    };
    el.textContent = fmt(0);
    requestAnimationFrame(step);
  });
}
function moveInk() {
  const ink = $('#tabInk'), b = document.querySelector('.tab[aria-selected="true"]');
  if (!ink || !b) return;
  ink.style.width = b.offsetWidth + 'px';
  ink.style.transform = `translateX(${b.offsetLeft}px)`;
}

function codeNames() {
  const o = {};
  S.calc.rows.forEach(r => { if (r.name || !(r.code in o)) o[r.code] = r.name || o[r.code] || ''; });
  return o;
}
const dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
const dayStr = n => new Date(n * 864e5).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round(dayNum(b) - dayNum(a));
function fmtDur(d) {
  if (d < 31) return d + ' 天';
  if (d < 365) { const m = Math.floor(d / 30.44), r = Math.round(d - m * 30.44); return m + ' 個月' + (r > 0 ? ' ' + r + ' 天' : ''); }
  const y = Math.floor(d / 365.25), m = Math.floor((d - y * 365.25) / 30.44);
  return y + ' 年' + (m ? ' ' + m + ' 個月' : '');
}
const tile = (k, v, cls, sub) => `<div class="tile"><div class="k">${k}</div><div class="v ${cls || ''}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
const chartW = () => Math.max(300, Math.min(1000, Math.round(($('#main').clientWidth || 360) - 66)));
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function compact(v) {
  const a = Math.abs(v);
  if (a >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '億';
  if (a >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '萬';
  return String(Math.round(v));
}
function xTicks(d0n, d1n, maxN) {
  const out = []; const a = new Date(d0n * 864e5), b = new Date(d1n * 864e5);
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
  const step = Math.max(1, Math.ceil(months / maxN));
  let y = a.getUTCFullYear(), m = a.getUTCMonth();
  if (Date.UTC(y, m, 1) / 864e5 < d0n) m++;
  let first = true, lastY = null;
  for (let i = 0; ; i += step, m += step) {
    const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12, n = Date.UTC(yy, mm, 1) / 864e5;
    if (n > d1n) break;
    out.push({ n, label: (first || yy !== lastY) ? `${yy}/${mm + 1}` : `${mm + 1}月` });
    first = false; lastY = yy;
    if (out.length > 40) break;
  }
  return out;
}

/* ---------- 股票水位 ---------- */
function etfChecks() {
  const names = codeNames(), saved = String(S.settings.waterEtf || '').split(',').map(x => x.trim()).filter(Boolean);
  const codes = [...new Set([...Object.keys(names).filter(isEtf), ...saved])].sort();
  if (!codes.length) return '<div class="hint">還沒有 ETF 的交易紀錄。記錄之後，這裡就會列出來讓你勾選。</div>';
  return codes.map(c => `<label class="hint" style="display:block;margin:3px 0"><input type="checkbox" class="etfck" value="${esc(c)}"${saved.includes(c) ? ' checked' : ''}> ${esc(c)} ${esc(names[c] || '')}</label>`).join('');
}
function waterData(inclList) {
  const s = S.settings, cap = Number(s.capital) || 0;
  const incl = new Set((inclList || String(s.waterEtf || '').split(',')).map(x => x.trim().toUpperCase()).filter(Boolean));
  const pos = Object.values(S.calc.pos).filter(p => !isEtf(p.code) || incl.has(p.code.toUpperCase()));
  const realized = pos.reduce((a, p) => a + p.realized, 0);
  const holds = pos.filter(p => p.shares > 1e-9 && p.cost > 0)
    .map(p => ({ code: p.code, name: p.name, shares: p.shares, cost: p.cost, since: p.periods.length ? p.periods[p.periods.length - 1].start : '9999' }));
  // 顏色跟著「股票」走：依這段持有的開始日排序，只要持股組合沒變，顏色就不變
  holds.slice().sort((a, b) => a.since < b.since ? -1 : a.since > b.since ? 1 : a.code < b.code ? -1 : 1).forEach((h, i) => h.ci = i);
  holds.sort((a, b) => b.cost - a.cost);
  const holdCost = holds.reduce((a, h) => a + h.cost, 0);
  const total = cap + (s.capitalPnl ? realized : 0);
  return { cap, incl: [...incl], realized, holds, holdCost, total, cash: total - holdCost, pct: total > 0 ? holdCost / total * 100 : null, warn: Number(s.warnLevel) || 0 };
}
function waterCard() {
  const w = waterData();
  if (!(w.cap > 0)) {
    return `<div class="card water"><h2>股票水位（不含 ETF）</h2>
      <div class="hint" style="margin-bottom:10px">水位＝目前持股成本 ÷ 總資金，看你有多少比例的錢已經放在股票上。先到「設定」填一次「操作本金」（拿來操作個股的資金，不含 ETF 的錢），這裡就會出現比例圖。</div>
      <div class="sub" style="margin:0 0 12px">目前系統算出的持股成本（個股${w.incl.length ? '＋' + esc(w.incl.join('、')) : ''}）：<b>${int(w.holdCost)}</b>${w.holds.length ? '（' + w.holds.map(h => esc(h.code)).join('、') + '）' : ''}</div>
      <button class="btn primary" data-goto="settings">前往設定</button></div>`;
  }
  const over = w.warn > 0 && w.pct != null && w.pct >= w.warn;
  const MAX = 8, shown = w.holds.slice(0, MAX), rest = w.holds.slice(MAX);
  const segs = shown.map(h => ({ label: `${h.code} ${h.name}`.trim(), cost: h.cost, shares: h.shares, color: `var(--c${(h.ci % 8) + 1})` }));
  if (rest.length) segs.push({ label: `其他 ${rest.length} 檔`, cost: rest.reduce((a, h) => a + h.cost, 0), color: 'var(--text-3)' });
  const base = Math.max(w.total, w.holdCost) || 1;               // 持股超過總資金時，條以持股為 100%
  const pctOf = c => c / base * 100;
  const wl = w.warn * Math.max(w.total, 0) / base;               // 警戒線也要換算到同一個比例尺
  const line = w.warn > 0 && w.warn <= 100 ? `<i class="wline" style="left:${wl}%"></i><span class="wmark${wl > 85 ? ' r' : ''}" style="left:${wl}%">警戒線 ${w.warn}%</span>` : '';
  const bar = segs.map((g, i) => `<span class="wseg" style="width:${pctOf(g.cost)}%;background:${g.color};animation-delay:${0.1 + i * 0.06}s" title="${esc(g.label)}：${int(g.cost)}（${pctOf(g.cost).toFixed(1)}%）"></span>`).join('');
  const rows = segs.map(g => `<tr><td><i style="background:${g.color}"></i></td><td>${esc(g.label)}</td><td class="num">${g.shares != null ? int(g.shares) : ''}</td><td class="num">${int(g.cost)}</td><td class="num">${w.total > 0 ? (g.cost / w.total * 100).toFixed(1) + '%' : ''}</td></tr>`).join('')
    + `<tr><td><i style="background:color-mix(in srgb, var(--text) 18%, transparent)"></i></td><td>現金</td><td class="num"></td><td class="num ${w.cash < 0 ? 'down' : ''}">${int(w.cash)}</td><td class="num">${w.total > 0 ? (w.cash / w.total * 100).toFixed(1) + '%' : ''}</td></tr>`;
  return `<div class="card water">
    <h2>股票水位${w.incl.length ? '（個股＋' + esc(w.incl.join('、')) + '）' : '（不含 ETF）'}</h2>
    <div class="big ${over ? 'wover' : ''}">${w.pct == null ? '–' : w.pct.toFixed(1) + '%'}</div>
    <div class="sub">${over ? '⚠ 已超過警戒線　' : ''}持股成本 ${int(w.holdCost)} ／ 總資金 ${int(w.total)}${S.settings.capitalPnl ? `（本金 ${int(w.cap)} ${w.realized < 0 ? '−' : '＋'} 已實現損益 ${int(Math.abs(w.realized))}）` : ''}</div>
    ${w.holdCost > w.total ? `<div class="banner">持股成本比總資金還多，請到「設定」確認操作本金有沒有填少，或漏記了入金。</div>` : ''}
    <div class="wwrap"><div class="wbar" role="img" aria-label="股票水位 ${w.pct == null ? '' : w.pct.toFixed(1) + '%'}">${bar}</div>${line}</div>
    ${segs.length ? `<div class="scroll"><table class="wlegend"><thead><tr><th></th><th>項目</th><th class="num">股數</th><th class="num">成本／金額</th><th class="num">佔總資金</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty" style="padding:12px 0">目前沒有持有個股，水位是 0%。</div>`}
    <div class="note">只算個股${w.incl.length ? '和你勾選的 ETF' : ''}：其他代碼 00 開頭的 ETF 不計入持股，也不計入已實現損益。持股用「買進成本」，不是現在的市價。很久以前買、沒記錄的股票不會算進來，水位會偏低；可以用「＋ 新增交易」補一筆當時的買進（價格填成本均價、手續費填 0）。</div>
  </div>`;
}

/* ---------- 總覽 ---------- */
function sumSells(list) {
  let pnl = 0, basis = 0, n = 0, win = 0;
  list.forEach(r => { if (isSell(r.type) && r.pnl != null) { pnl += r.pnl; if (r.basis > 0) basis += r.basis; n++; if (r.pnl > 0) win++; } });
  return { pnl, basis, ret: retOf(pnl, basis), n, win };
}
function viewOverview() {
  const rows = S.calc.rows, now = today();
  const all = sumSells(rows);
  const yr = sumSells(rows.filter(r => r.date.startsWith(now.slice(0, 4))));
  const mo = sumSells(rows.filter(r => r.date.startsWith(now.slice(0, 7))));
  const fees = rows.reduce((a, r) => a + r.fee + r.tax, 0);
  const warns = rows.filter(r => r.warn).length;
  const RANGES = [['all', '全部'], ['y', '今年'], ['6m', '近 6 個月'], ['3m', '近 3 個月']];
  const cc = cumChart();
  if (!rows.length) {
    return `<div class="hero"><div class="k">歡迎使用股票帳</div><div class="big" style="font-size:22px;margin:6px 0 10px">還沒有任何交易</div>
      <div class="chips"><span class="chip">按「＋」新增第一筆</span><span class="chip">或到「設定」匯入舊資料</span></div></div>
      <div class="card"><button class="btn primary" data-goto="settings">匯入舊版試算表 / Excel</button></div>`;
  }
  return `
    ${warns ? `<div class="banner">有 ${warns} 筆賣出找不到足夠的買進紀錄（可能是很久以前買的沒記錄），這幾筆的損益先不計算。到「交易明細」點黃色的「⚠ 補損益」，手動輸入損益就會算進去。</div>` : ''}
    <div class="hero">
      <div class="k">累計已實現損益</div>
      <div class="big">${counter(all.pnl, 'signed')}</div>
      <div class="chips">
        <span class="chip">報酬率 ${counter(all.ret, 'pct')}</span>
        <span class="chip">賣出 ${all.n} 筆・勝率 ${all.n ? Math.round(all.win / all.n * 100) + '%' : '–'}</span>
      </div>
    </div>
    <div class="tiles">
      ${tile(now.slice(0, 4) + ' 年損益', counter(yr.pnl, 'signed'), pnlCls(yr.pnl), '報酬率 ' + pct(yr.ret))}
      ${tile('本月損益', counter(mo.pnl, 'signed'), pnlCls(mo.pnl), '報酬率 ' + pct(mo.ret))}
      ${tile('累計手續費＋證交稅', counter(fees, 'int'))}
      ${tile('交易筆數', counter(rows.length, 'int'), '', Object.values(S.calc.pos).filter(p => p.shares > 0).length + ' 檔持有中')}
    </div>
    ${waterCard()}
    <div class="card">
      <div class="filters" style="justify-content:space-between">
        <h2 style="margin:0">累計損益曲線</h2>
        <div class="seg" role="group" aria-label="區間">${RANGES.map(([k, l]) => `<button type="button" data-range="${k}" aria-pressed="${k === S.cum.range}">${l}</button>`).join('')}</div>
      </div>
      <div class="chart-wrap" id="cumWrap">${cc.html}<div class="tip" id="cumTip"></div></div>
      ${cc.pts.length ? `<div class="note">線是累計已實現損益，兩次賣出之間不會變動；圓點是有賣出的日子（紅＝當天賺、綠＝當天賠）。點一下或把滑鼠移上去看那天賣了什麼。</div>` : ''}
    </div>
    <div class="card">
      <h2>各股票已實現損益（點一下看明細）</h2>
      ${stockBars()}
    </div>`;
}

let cumPts = [];
function cumChart() {
  const nowStr = today(), r = S.cum.range;
  let from = null;
  if (r === 'y') from = nowStr.slice(0, 4) + '-01-01';
  else if (r === '6m' || r === '3m') from = dayStr(dayNum(nowStr) - (r === '6m' ? 183 : 91));
  const sells = S.calc.rows.filter(x => isSell(x.type) && x.pnl != null && (!from || x.date >= from));
  cumPts = [];
  if (!sells.length) return { html: `<div class="empty">${from ? '這個區間' : ''}還沒有已計算損益的賣出。</div>`, pts: [] };
  const map = new Map();
  sells.forEach(x => { const g = map.get(x.date) || { date: x.date, pnl: 0, items: [] }; g.pnl += x.pnl; g.items.push(x); map.set(x.date, g); });
  const days = [...map.values()];
  let acc = 0; days.forEach(g => { acc += g.pnl; g.cum = acc; });
  const lastDate = days[days.length - 1].date;
  const d0 = from ? dayNum(from) : dayNum(days[0].date) - 4;
  let d1 = Math.max(dayNum(nowStr), dayNum(lastDate)); if (d1 <= d0) d1 = d0 + 1;
  const W = chartW(), H = 260, L = 56, R = 16, T = 14, B = 28;
  let lo = Math.min(0, ...days.map(g => g.cum)), hi = Math.max(0, ...days.map(g => g.cum));
  if (lo === 0 && hi === 0) hi = 1;
  const step = niceStep((hi - lo) / 4);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const X = n => L + (n - d0) / (d1 - d0) * (W - L - R);
  const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let g = '';
  for (let v = lo; v <= hi + step / 2; v += step) {
    g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-width="${Math.abs(v) < 1e-9 ? 1.5 : 1}"/>`;
    g += `<text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-3)">${compact(v)}</text>`;
  }
  xTicks(d0, d1, Math.max(3, Math.floor(W / 110))).forEach(t => { g += `<text x="${X(t.n)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--text-3)">${t.label}</text>`; });
  let d = `M${X(d0)},${Y(0)}`;
  days.forEach(q => { q.x = X(dayNum(q.date)); q.y = Y(q.cum); d += ` H${q.x} V${q.y}`; });
  d += ` H${X(d1)}`;
  const area = `<path class="area" d="${d} V${Y(0)} Z" fill="url(#cumFill)"/>`;
  const line = `<path class="draw" pathLength="1" d="${d}" fill="none" stroke="var(--series)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const span = X(d1) - X(d0) || 1;
  const dots = days.map(q => `<circle class="dot" style="animation-delay:${(0.15 + (q.x - X(d0)) / span * 1.0).toFixed(2)}s" cx="${q.x}" cy="${q.y}" r="4.5" fill="${q.pnl >= 0 ? 'var(--up-bar)' : 'var(--down-bar)'}" stroke="var(--surface)" stroke-width="2"/>`).join('');
  cumPts = days; cumPts.W = W;
  const html = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="累計已實現損益曲線，最新累計 ${int(acc)}">
    <defs><linearGradient id="cumFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--series)" stop-opacity=".22"/><stop offset="1" stop-color="var(--series)" stop-opacity="0"/></linearGradient></defs>
    ${g}${area}${line}${dots}
    <line id="cross" y1="${T}" y2="${H - B}" stroke="var(--text-3)" stroke-dasharray="3 3" style="display:none"/>
    <circle id="ring" r="8" fill="none" stroke="var(--accent)" stroke-width="2" style="display:none"/>
    <rect id="cumHit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" style="touch-action:pan-y"/></svg>`;
  return { html, pts: days };
}
function bindCum() {
  const wrap = $('#cumWrap'); if (!wrap || !cumPts.length) return;
  const svg = wrap.querySelector('svg'), tip = $('#cumTip'), cross = $('#cross'), ring = $('#ring'), hit = $('#cumHit');
  const hide = () => { tip.style.display = cross.style.display = ring.style.display = 'none'; };
  const move = e => {
    const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * cumPts.W;
    let best = 0, bd = Infinity;
    cumPts.forEach((q, i) => { const dd = Math.abs(q.x - vx); if (dd < bd) { bd = dd; best = i; } });
    const q = cumPts[best];
    cross.setAttribute('x1', q.x); cross.setAttribute('x2', q.x); cross.style.display = '';
    ring.setAttribute('cx', q.x); ring.setAttribute('cy', q.y); ring.style.display = '';
    const items = q.items.slice(0, 5).map(x => `<div><span>${esc(x.code)} ${esc(x.name)}</span><span class="${pnlCls(x.pnl)}">${signed(x.pnl)}</span></div>`).join('');
    tip.innerHTML = `<b>${q.date.replace(/-/g, '/')}</b>${items}${q.items.length > 5 ? `<div class="muted"><span>…另 ${q.items.length - 5} 筆</span><span></span></div>` : ''}
      <div style="border-top:1px solid var(--line);margin-top:4px;padding-top:4px"><span>累計</span><b class="${pnlCls(q.cum)}" style="margin:0">${signed(q.cum)}</b></div>`;
    tip.style.display = 'block';
    const px = q.x / cumPts.W * r.width;
    tip.style.left = Math.max(0, Math.min(px - tip.offsetWidth / 2, r.width - tip.offsetWidth)) + 'px'; tip.style.top = '2px';
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', hide);
}

function stockBars() {
  const by = {};
  S.calc.rows.forEach(r => {
    const o = by[r.code] || (by[r.code] = { code: r.code, name: '', sells: 0, pnl: 0, basis: 0, unk: 0 });
    if (r.name) o.name = r.name;
    if (isSell(r.type)) { o.sells++; o.pnl += r.pnl || 0; if (r.basis > 0) o.basis += r.basis; if (r.warn) o.unk++; }
  });
  const list = Object.values(by).filter(o => o.sells > 0).sort((a, b) => b.pnl - a.pnl);
  if (!list.length) return `<div class="empty">還沒有賣出紀錄。按右上角「＋」新增交易，或到「設定」匯入 Excel。</div>`;
  const maxPos = Math.max(0, ...list.map(o => o.pnl)), maxNeg = Math.max(0, ...list.map(o => -o.pnl)), tot = (maxPos + maxNeg) || 1;
  const zero = maxNeg / tot * 100;
  return list.map((o, i) => {
    const w = Math.abs(o.pnl) / tot * 100, pos = o.pnl >= 0, open = S.sel === o.code;
    const bar = `<span class="b${pos ? '' : ' neg'}" style="left:${pos ? zero : zero - w}%;width:${Math.max(w, 0.8)}%;background:${pos ? 'var(--up-bar)' : 'var(--down-bar)'};border-radius:${pos ? '0 4px 4px 0' : '4px 0 0 4px'};animation-delay:${Math.min(i * 0.04, 0.6)}s"></span>`;
    const ret = retOf(o.pnl, o.basis);
    return `<button class="sbar" data-stock="${esc(o.code)}" aria-expanded="${open}" title="${open ? '收合' : '展開'}明細">
      <span class="sl">${esc(o.code)} ${esc(o.name)}<small>${o.sells} 筆賣出</small></span>
      <span class="st"><span class="zero" style="left:${zero}%"></span>${bar}</span>
      <span class="sv ${o.unk === o.sells ? '' : pnlCls(o.pnl)}" ${o.unk ? 'title="有賣出還沒算出損益，點開補上"' : ''}>${o.unk === o.sells ? '⚠ 未計算' : signed(o.pnl) + (o.unk ? ' ⚠' : '') + `<small>${pct(ret)}</small>`}</span></button>
      ${open ? stockDetail(o.code) : ''}`;
  }).join('');
}
function stockDetail(code) {
  const rows = S.calc.rows.filter(r => r.code === code);
  return `<div class="detail scroll"><table>
    <thead><tr><th>日期</th><th>類型</th><th class="num">價格</th><th class="num">數量</th><th class="num">損益</th><th class="num">報酬率</th><th></th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${esc(r.date.replace(/-/g, '/'))}</td>
      <td><span class="pill ${isSell(r.type) ? 'sell' : 'buy'}">${esc(r.type.replace('普通', ''))}</span></td>
      <td class="num">${num2(r.price)}</td><td class="num">${int(r.qty)}</td>
      <td class="num ${pnlCls(r.pnl)}">${r.warn ? '⚠ 未計算' : (r.pnl == null ? '' : signed(r.pnl) + (r.manual ? ' ✎' : ''))}</td>
      <td class="num ${pnlCls(r.ret)}">${r.ret == null ? '' : pct(r.ret)}</td>
      <td class="actions"><button class="btn sm" data-edit="${esc(r.id)}">編輯</button></td></tr>`).join('')}</tbody></table></div>`;
}

/* ---------- 交易明細 ---------- */
function months() { return [...new Set(S.calc.rows.map(r => r.date.slice(0, 7)))].sort(); }
function viewRecords() {
  const ms = months();
  if (S.f.month === null) S.f.month = ms.length ? ms[ms.length - 1] : '';
  const codes = Object.keys(codeNames()).sort();
  const rows = S.calc.rows.filter(r =>
    (!S.f.month || r.date.startsWith(S.f.month)) && (!S.f.code || r.code === S.f.code) && (!S.f.type || r.type === S.f.type)).reverse();   // 新的在上面
  const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const names = codeNames();
  const sp = sumSells(rows);
  const pnlCell = r => r.warn ? `<button class="btn sm warn" data-edit="${esc(r.id)}" title="找不到足夠的買進紀錄，點一下手動輸入損益">⚠ 補損益</button>`
    : (r.pnl == null ? '' : `${int(r.pnl)}${r.manual ? ' <span class="muted" title="手動輸入的損益">✎</span>' : ''}${r.ret != null ? `<span class="ret">${pct(r.ret)}</span>` : ''}`);
  let lastDay = '';
  const cards = rows.map(r => {
    const head = r.date !== lastDay ? `<div class="dayhead">${esc(r.date.replace(/-/g, '/'))}</div>` : ''; lastDay = r.date;
    return `${head}<div class="trow" data-edit="${esc(r.id)}" data-row="${esc(r.id)}">
      <div class="t1"><span>${esc(r.code)} ${esc(r.name)}</span><span class="pill ${isSell(r.type) ? 'sell' : 'buy'}">${esc(r.type.replace('普通', '').replace('定期定額買進', '定額'))}</span></div>
      <div class="tr"><span class="a ${pnlCls(r.pnl)}">${r.warn ? '<span class="pw">⚠ 補損益</span>' : r.pnl != null ? signed(r.pnl) : num2(r.cash)}</span></div>
      <div class="t2">${num2(r.price)} × ${int(r.qty)} 股・費 ${int(r.fee + r.tax)}${r.note ? '・' + esc(r.note) : ''}</div>
      <div class="tr t2">${r.ret != null ? pct(r.ret) : isSell(r.type) ? '' : '現金流'}</div></div>`;
  }).join('');
  return `
    <div class="filters">
      <select data-f="month" aria-label="月份">${opt('', S.f.month, '全部月份')}${ms.slice().reverse().map(m => opt(m, S.f.month, m.slice(0, 4) + ' 年 ' + Number(m.slice(5)) + ' 月')).join('')}</select>
      <select data-f="code" aria-label="股票">${opt('', S.f.code, '全部股票')}${codes.map(c => opt(c, S.f.code, c + ' ' + names[c])).join('')}</select>
      <select data-f="type" aria-label="類型">${opt('', S.f.type, '全部類型')}${TYPES.map(t => opt(t, S.f.type, t)).join('')}</select>
      <span class="muted">${rows.length} 筆</span>
    </div>
    ${rows.length ? `<div class="tiles">
      ${tile('已實現損益', counter(sp.pnl, 'signed'), pnlCls(sp.pnl), '報酬率 ' + pct(sp.ret))}
      ${tile('手續費＋證交稅', counter(sum('fee') + sum('tax'), 'int'))}
    </div>` : ''}
    <div class="card scroll ttable" style="padding:4px 8px">
      ${rows.length ? `<table>
        <thead><tr><th>股票</th><th>交易類型</th><th>交易日期</th><th class="num">價格</th><th class="num">數量</th><th class="num">手續費</th><th class="num">證交稅</th><th class="num">總投入現金流</th><th class="num">損益／報酬率</th><th></th></tr></thead>
        <tbody>${rows.map(r => `<tr data-row="${esc(r.id)}">
          <td>${esc(r.code)} ${esc(r.name)}</td>
          <td><span class="pill ${isSell(r.type) ? 'sell' : 'buy'}">${esc(r.type)}</span></td>
          <td>${esc(r.date.replace(/-/g, '/'))}</td>
          <td class="num">${num2(r.price)}</td>
          <td class="num">${int(r.qty)}</td>
          <td class="num">${num2(r.fee)}</td>
          <td class="num">${r.tax ? num2(r.tax) : ''}</td>
          <td class="num">${num2(r.cash)}</td>
          <td class="num ${pnlCls(r.pnl)}">${pnlCell(r)}</td>
          <td class="actions"><button class="btn sm" data-edit="${esc(r.id)}">編輯</button></td></tr>`).join('')}</tbody>
        <tfoot><tr><td colspan="5">合計</td><td class="num">${int(sum('fee'))}</td><td class="num">${int(sum('tax'))}</td><td class="num">${num2(sum('cash'))}</td><td class="num ${pnlCls(sum('pnl'))}">${int(sum('pnl'))}</td><td></td></tr></tfoot>
      </table>` : `<div class="empty">這個條件下沒有交易。</div>`}
    </div>
    <div class="card tlist" style="padding:4px 12px">${rows.length ? cards : `<div class="empty">這個條件下沒有交易。</div>`}</div>`;
}

/* ---------- 月報表 ---------- */
// [代碼, 完整名稱, 手機上的短名稱]
const METRICS = [['pnl', '已實現損益', '損益'], ['ret', '報酬率', '報酬率'], ['buy', '買進投入', '買進'], ['sell', '賣出回收', '賣出'], ['cost', '手續費＋稅', '費用']];
function monthlyStats(year) {
  const out = Array.from({ length: 12 }, () => ({ pnl: 0, basis: 0, buy: 0, sell: 0, fee: 0, tax: 0, n: 0 }));
  S.calc.rows.forEach(r => {
    if (!r.date.startsWith(year + '-')) return;
    const m = out[Number(r.date.slice(5, 7)) - 1];
    m.n++; m.fee += r.fee; m.tax += r.tax;
    if (isSell(r.type)) { m.sell += r.cash; m.pnl += r.pnl || 0; if (r.basis > 0) m.basis += r.basis; } else m.buy += -r.cash;
  });
  out.forEach(m => { m.cost = m.fee + m.tax; m.ret = retOf(m.pnl, m.basis); });
  return out;
}
function viewReport() {
  const years = [...new Set(S.calc.rows.map(r => r.date.slice(0, 4)))].sort();
  if (!years.length) return `<div class="card"><div class="empty">還沒有資料。</div></div>`;
  if (!S.rep.year || !years.includes(S.rep.year)) S.rep.year = years[years.length - 1];
  const st = monthlyStats(S.rep.year);
  const tot = st.reduce((a, m) => { for (const k of ['pnl', 'basis', 'buy', 'sell', 'fee', 'tax', 'cost', 'n']) a[k] += m[k]; return a; }, { pnl: 0, basis: 0, buy: 0, sell: 0, fee: 0, tax: 0, cost: 0, n: 0 });
  const mname = METRICS.find(x => x[0] === S.rep.metric)[1];
  const yopts = years.slice().reverse().map(y => `<option value="${y}"${y === S.rep.year ? ' selected' : ''}>${y} 年</option>`).join('');
  return `
    <div class="tiles">
      ${tile(S.rep.year + ' 年損益', counter(tot.pnl, 'signed'), pnlCls(tot.pnl))}
      ${tile('全年報酬率', counter(retOf(tot.pnl, tot.basis), 'pct'), pnlCls(tot.pnl))}
      ${tile('買進投入', counter(tot.buy, 'int'))}
      ${tile('手續費＋證交稅', counter(tot.cost, 'int'))}
    </div>
    <div class="card">
      <div class="filters" style="justify-content:space-between">
        <h2 style="margin:0">各月${esc(mname)}</h2>
        <div class="repctl">
          <select data-rep="year" aria-label="年度">${yopts}</select>
          <div class="seg" role="group" aria-label="指標">${METRICS.map(([k, l, sh]) => `<button type="button" data-metric="${k}" aria-pressed="${k === S.rep.metric}" aria-label="${l}"><span class="lg">${l}</span><span class="sh" aria-hidden="true">${sh}</span></button>`).join('')}</div>
        </div>
      </div>
      <div class="chart-wrap" id="chartWrap">${barChart(st)}<div class="tip" id="tip"></div></div>
      ${S.rep.metric === 'pnl' || S.rep.metric === 'ret' ? `<div class="note">紅色＝獲利、綠色＝虧損（台股慣例）；虧損的柱子往基準線下方長。損益算在賣出當月；報酬率＝損益 ÷ 賣出部位的買進成本。</div>` : ''}
    </div>
    <div class="card scroll">
      <h2>${S.rep.year} 年明細表</h2>
      <table>
        <thead><tr><th>月份</th><th class="num">筆數</th><th class="num">買進投入</th><th class="num">賣出回收</th><th class="num">手續費</th><th class="num">證交稅</th><th class="num">已實現損益</th><th class="num">報酬率</th></tr></thead>
        <tbody>${st.map((m, i) => m.n ? `<tr><td>${i + 1} 月</td><td class="num">${m.n}</td><td class="num">${int(m.buy)}</td><td class="num">${int(m.sell)}</td><td class="num">${int(m.fee)}</td><td class="num">${int(m.tax)}</td><td class="num ${pnlCls(m.pnl)}">${int(m.pnl)}</td><td class="num ${pnlCls(m.pnl)}">${m.ret == null ? '' : pct(m.ret)}</td></tr>` : '').join('')}</tbody>
        <tfoot><tr><td>全年</td><td class="num">${tot.n}</td><td class="num">${int(tot.buy)}</td><td class="num">${int(tot.sell)}</td><td class="num">${int(tot.fee)}</td><td class="num">${int(tot.tax)}</td><td class="num ${pnlCls(tot.pnl)}">${int(tot.pnl)}</td><td class="num ${pnlCls(tot.pnl)}">${pct(retOf(tot.pnl, tot.basis))}</td></tr></tfoot>
      </table>
    </div>`;
}
let chartData = null;
function barChart(st) {
  const key = S.rep.metric, isRet = key === 'ret';
  const vals = st.map(m => isRet ? (m.ret == null ? 0 : m.ret * 100) : m[key]);
  chartData = st;
  const W = chartW(), H = 260, L = 52, R = 10, T = 12, B = 28;
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  if (lo === 0 && hi === 0) hi = 1;
  const step = niceStep((hi - lo) / 4);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const band = (W - L - R) / 12, bw = Math.min(34, band * 0.58);
  const lab = v => isRet ? +v.toFixed(1) + '%' : compact(v);
  let g = '';
  for (let v = lo; v <= hi + step / 2; v += step) {
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="${Math.abs(v) < 1e-9 ? 1.5 : 1}"/>`;
    g += `<text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-3)">${lab(v)}</text>`;
  }
  let bars = '', hit = '';
  vals.forEach((v, i) => {
    const cx = L + band * (i + 0.5), x = cx - bw / 2;
    g += `<text x="${cx}" y="${H - 8}" text-anchor="middle" font-size="11" fill="var(--text-3)">${band < 36 ? i + 1 : (i + 1) + '月'}</text>`;
    if (v) {
      const y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0), r = Math.min(5, h / 2);
      const col = key === 'pnl' || isRet ? (v > 0 ? 'var(--up-bar)' : 'var(--down-bar)') : 'var(--series)';
      const d = v > 0
        ? `M${x},${y0} V${y1 + r} a${r},${r} 0 0 1 ${r},${-r} H${x + bw - r} a${r},${r} 0 0 1 ${r},${r} V${y0} Z`
        : `M${x},${y0} V${y1 - r} a${r},${r} 0 0 0 ${r},${r} H${x + bw - r} a${r},${r} 0 0 0 ${r},${-r} V${y0} Z`;
      bars += `<path class="bar ${v > 0 ? 'pos' : 'neg'}" style="animation-delay:${(i * 0.035).toFixed(3)}s" d="${d}" fill="${col}"/>`;
    }
    hit += `<rect class="hit" data-i="${i}" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" fill="transparent" tabindex="0" role="img" aria-label="${i + 1}月 ${METRICS.find(m => m[0] === key)[1]} ${isRet ? lab(v) : int(v)}"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="每月圖表">${g}${bars}${hit}</svg>`;
}
function bindChart() {
  const wrap = $('#chartWrap'); if (!wrap) return;
  const tip = $('#tip');
  const show = el => {
    const m = chartData[Number(el.dataset.i)];
    if (!m.n) { tip.style.display = 'none'; return; }
    tip.innerHTML = `<b>${Number(el.dataset.i) + 1} 月（${m.n} 筆）</b>
      <div><span>已實現損益</span><span class="${pnlCls(m.pnl)}">${int(m.pnl)}</span></div>
      <div><span>報酬率</span><span class="${pnlCls(m.pnl)}">${pct(m.ret)}</span></div>
      <div><span>買進投入</span><span>${int(m.buy)}</span></div>
      <div><span>賣出回收</span><span>${int(m.sell)}</span></div>
      <div><span>手續費＋證交稅</span><span>${int(m.cost)}</span></div>`;
    tip.style.display = 'block';
    const wr = wrap.getBoundingClientRect(), er = el.getBoundingClientRect();
    let left = er.left - wr.left + er.width / 2 - tip.offsetWidth / 2;
    left = Math.max(0, Math.min(left, wr.width - tip.offsetWidth));
    tip.style.left = left + 'px'; tip.style.top = '4px';
  };
  wrap.querySelectorAll('.hit').forEach(el => {
    el.addEventListener('mouseenter', () => show(el));
    el.addEventListener('focus', () => show(el));
    el.addEventListener('click', () => show(el));
    el.addEventListener('mouseleave', () => tip.style.display = 'none');
    el.addEventListener('blur', () => tip.style.display = 'none');
  });
}

/* ---------- 持有時間 ---------- */
let holdItems = [];
function holdData() {
  const nowStr = today(), groups = [];
  Object.values(S.calc.pos).forEach(p => {
    if (!p.periods.length) return;
    const periods = p.periods.map(c => ({ ...c, code: p.code, name: p.name, open: !c.end, days: daysBetween(c.start, c.end || nowStr) }));
    const open = periods.some(c => c.open);
    groups.push({ code: p.code, name: p.name, periods, open, firstStart: periods[0].start, lastEnd: periods[periods.length - 1].end || nowStr });
  });
  groups.sort((a, b) => (b.open - a.open) || (a.open ? (a.firstStart < b.firstStart ? -1 : 1) : (a.lastEnd < b.lastEnd ? 1 : -1)));
  return groups;
}
function periodColor(c) {
  if (c.open) return 'var(--series)';
  if (c.unknown || c.pnl === 0) return 'var(--text-3)';
  return c.pnl > 0 ? 'var(--up-bar)' : 'var(--down-bar)';
}
function viewHold() {
  const groups = holdData();
  if (!groups.length) return `<div class="card"><div class="empty">還沒有交易紀錄。</div></div>`;
  const nowStr = today();
  const all = groups.flatMap(g => g.periods);
  const closed = all.filter(c => !c.open && !c.unknown);
  const avg = list => list.length ? Math.round(list.reduce((a, c) => a + c.days, 0) / list.length) : null;
  const win = closed.filter(c => c.pnl > 0), lose = closed.filter(c => c.pnl < 0);
  const openList = all.filter(c => c.open).sort((a, b) => b.days - a.days);
  const avgTile = (k, list) => tile(k, list.length ? fmtDur(avg(list)) : '–', '', list.length ? list.length + ' 段' : '');
  const W = 720, L = 132, R = 18, T = 28, RH = 36;
  const d0 = Math.min(...all.map(c => dayNum(c.start))) - 2, d1raw = Math.max(dayNum(nowStr), ...all.map(c => dayNum(c.end || c.start)));
  const d1 = d1raw <= d0 ? d0 + 1 : d1raw;
  const H = T + groups.length * RH + 8;
  const X = n => L + (n - d0) / (d1 - d0) * (W - L - R);
  let g = '';
  xTicks(d0, d1, 8).forEach(t => {
    g += `<line x1="${X(t.n)}" x2="${X(t.n)}" y1="${T - 6}" y2="${H - 8}" stroke="var(--line)"/><text x="${X(t.n)}" y="${T - 12}" text-anchor="middle" font-size="11" fill="var(--text-3)">${t.label}</text>`;
  });
  holdItems = [];
  groups.forEach((gr, i) => {
    const y = T + i * RH, cy = y + RH / 2;
    const nm = gr.name.length > 5 ? gr.name.slice(0, 5) + '…' : gr.name;
    g += `<line x1="0" x2="${W}" y1="${y + RH}" y2="${y + RH}" stroke="var(--line)" stroke-opacity=".6"/>`;
    g += `<text x="${L - 10}" y="${cy + 4}" text-anchor="end" font-size="12.5" fill="var(--text)">${esc(gr.code)} ${esc(nm)}</text>`;
    gr.periods.forEach(c => {
      const k = holdItems.push(c) - 1;
      const x1 = X(dayNum(c.start)), x2 = X(dayNum(c.end || nowStr)), w = Math.max(x2 - x1, 5);
      const lab = fmtDur(c.days) + (c.open ? ' · 持有中' : '');
      g += `<rect class="hseg" style="animation-delay:${Math.min(i * 0.04, 0.6).toFixed(2)}s;cursor:pointer" data-k="${k}" x="${x1}" y="${cy - 9}" width="${w}" height="18" rx="5" fill="${periodColor(c)}" tabindex="0" role="img" aria-label="${esc(gr.code)} 持有 ${esc(lab)}"/>`;
      if (w >= 92) g += `<text x="${x1 + 8}" y="${cy + 4}" font-size="11.5" fill="var(--on-bar)" font-weight="600" pointer-events="none">${lab}</text>`;
      else if (w >= 46) g += `<text x="${x1 + 6}" y="${cy + 4}" font-size="11" fill="var(--on-bar)" font-weight="600" pointer-events="none">${fmtDur(c.days)}</text>`;
      else if (x2 + 56 < W) g += `<text x="${x2 + 6}" y="${cy + 4}" font-size="11" fill="var(--text-2)" pointer-events="none">${fmtDur(c.days)}</text>`;
      else g += `<text x="${x1 - 6}" y="${cy + 4}" text-anchor="end" font-size="11" fill="var(--text-2)" pointer-events="none">${fmtDur(c.days)}</text>`;
    });
  });
  const tbl = groups.flatMap(gr => gr.periods.map(c => `<tr>
      <td>${esc(c.code)} ${esc(c.name)}</td><td>${esc(c.start.replace(/-/g, '/'))}</td><td>${c.open ? '<span class="muted">持有中</span>' : esc(c.end.replace(/-/g, '/'))}</td>
      <td class="num">${esc(fmtDur(c.days))}</td><td class="num">${c.buys} / ${c.sells}</td>
      <td class="num ${c.unknown ? '' : pnlCls(c.pnl)}">${c.unknown ? '⚠ 未計算' : (c.sells ? signed(c.pnl) : '')}</td>
      <td class="num ${c.unknown ? '' : pnlCls(c.pnl)}">${c.unknown || !c.sells ? '' : pct(retOf(c.pnl, c.basis))}</td></tr>`)).join('');
  return `
    <div class="tiles">
      ${tile('目前持有中', openList.length + ' 檔', '', openList.length ? `最久：${esc(openList[0].code)} ${esc(fmtDur(openList[0].days))}` : '')}
      ${avgTile('已賣出平均持有', closed)}
      ${avgTile('賺錢的平均持有', win)}
      ${avgTile('賠錢的平均持有', lose)}
    </div>
    <div class="card">
      <h2>每檔股票抱了多久</h2>
      <div class="legend"><span><i style="background:var(--series)"></i>持有中</span><span><i style="background:var(--up-bar)"></i>已賣出・賺</span><span><i style="background:var(--down-bar)"></i>已賣出・賠</span><span><i style="background:var(--text-3)"></i>損益未知</span></div>
      <div class="scroll"><div class="chart-wrap" id="holdWrap" style="min-width:640px">
        <svg viewBox="0 0 ${W} ${H}" role="group" aria-label="持有時間軸">${g}</svg><div class="tip" id="holdTip"></div>
      </div></div>
      <div class="note">一條橫條＝從買進（庫存從 0 變成有）到賣光為止的一段持有。從第一筆「有記錄」的買進開始算，更早沒記錄的買進不會算進去。同一檔賣光後再買，會變成新的一段。</div>
    </div>
    <div class="card scroll">
      <h2>持有區段明細</h2>
      <table><thead><tr><th>股票</th><th>開始</th><th>結束</th><th class="num">持有</th><th class="num">買／賣次數</th><th class="num">這段已實現損益</th><th class="num">報酬率</th></tr></thead><tbody>${tbl}</tbody></table>
    </div>`;
}
function bindHold() {
  const wrap = $('#holdWrap'); if (!wrap) return;
  const tip = $('#holdTip');
  const show = el => {
    const c = holdItems[Number(el.dataset.k)];
    tip.innerHTML = `<b>${esc(c.code)} ${esc(c.name)}</b>
      <div><span>期間</span><span>${c.start.replace(/-/g, '/')} → ${c.open ? '持有中' : c.end.replace(/-/g, '/')}</span></div>
      <div><span>持有</span><span>${esc(fmtDur(c.days))}（${c.days} 天）</span></div>
      <div><span>買進／賣出</span><span>${c.buys} 次 ／ ${c.sells} 次</span></div>
      <div><span>已實現損益</span><span class="${c.unknown ? '' : pnlCls(c.pnl)}">${c.unknown ? '⚠ 未計算' : (c.sells ? signed(c.pnl) + '（' + pct(retOf(c.pnl, c.basis)) + '）' : '尚未賣出')}</span></div>`;
    tip.style.display = 'block';
    const wr = wrap.getBoundingClientRect(), er = el.getBoundingClientRect();
    tip.style.left = Math.max(0, Math.min(er.left - wr.left + er.width / 2 - tip.offsetWidth / 2, wr.width - tip.offsetWidth)) + 'px';
    let top = er.top - wr.top - tip.offsetHeight - 6; if (top < 0) top = er.bottom - wr.top + 6;
    tip.style.top = top + 'px';
  };
  const hide = () => tip.style.display = 'none';
  wrap.querySelectorAll('.hseg').forEach(el => {
    el.addEventListener('mouseenter', () => show(el)); el.addEventListener('focus', () => show(el)); el.addEventListener('click', () => show(el));
    el.addEventListener('mouseleave', hide); el.addEventListener('blur', hide);
  });
}

/* ---------- 設定／匯入／備份 ---------- */
function viewSettings() {
  const s = S.settings, u = St.status.user;
  const wd = waterData(), cur = getTheme();
  return `
    <div class="card">
      <h2>外觀</h2>
      <div class="themepick" role="group" aria-label="外觀">${['auto', 'light', 'dark'].map(k => `<button type="button" data-theme-pick="${k}" aria-pressed="${k === cur}"><span class="sw" aria-hidden="true">${THEME_SWATCH[k]}</span>${THEMES[k]}</button>`).join('')}</div>
      <div class="hint" style="margin-top:10px">「跟隨系統」會跟著手機的深色模式自動切換；選淺色或深色就固定不變。右上角的按鈕也可以快速切換。</div>
      <h2 style="margin-top:18px">風格</h2>
      <div class="themepick stylepick" role="group" aria-label="風格">${Object.keys(STYLES).map(k => `<button type="button" data-style-pick="${k}" aria-pressed="${k === getStyle()}"><span class="sw" aria-hidden="true">${STYLE_SWATCH[k]}</span>${STYLES[k]}</button>`).join('')}</div>
      <div class="hint" style="margin-top:10px">玻璃：iOS 風格的半透明毛玻璃；經典：實色卡片，比較省電。外觀和風格只存在這台裝置。</div>
    </div>
    <div class="card">
      <h2>帳號與同步</h2>
      ${St.status.mode === 'local'
        ? `<div class="hint">目前是<b>本機模式</b>：資料只存在這台裝置的瀏覽器，換手機或清除瀏覽資料就會不見。設定好 Firebase 之後就能登入同步。</div>`
        : `<div class="row-end" style="justify-content:space-between"><div class="hint">已登入：<b>${esc(u && (u.email || u.displayName) || '')}</b><br>資料會自動同步到雲端；沒網路時也能記帳，連線後自動上傳。</div><button class="btn" data-act="signout">登出</button></div>`}
    </div>
    <div class="card">
      <h2>費用與成本法</h2>
      <div class="grid2" style="max-width:520px">
        <div class="field"><label for="sDisc">手續費折數（3 = 3 折）</label><input type="number" id="sDisc" step="0.1" min="0" max="10" value="${Number((s.discount * 10).toFixed(2))}"></div>
        <div class="field"><label for="sMin">最低手續費（元）</label><input type="number" id="sMin" step="1" min="0" value="${s.minFee}"></div>
        <div class="field"><label for="sDca">定期定額每筆手續費（元）</label><input type="number" id="sDca" step="1" min="0" value="${s.dcaFee}"></div>
        <div class="field"><label for="sMethod">成本計算方式</label><select id="sMethod"><option value="avg"${s.method === 'avg' ? ' selected' : ''}>平均成本</option><option value="fifo"${s.method === 'fifo' ? ' selected' : ''}>先進先出</option></select></div>
        <div class="field"><label for="sStax">一般股票證交稅（%）</label><input type="number" id="sStax" step="0.01" min="0" value="${Number((s.stockTax * 100).toFixed(3))}"></div>
        <div class="field"><label for="sEtax">ETF 證交稅（%）</label><input type="number" id="sEtax" step="0.01" min="0" value="${Number((s.etfTax * 100).toFixed(3))}"></div>
        <div class="field"><label for="sBtax">債券 ETF 證交稅（%）</label><input type="number" id="sBtax" step="0.01" min="0" value="${Number((s.bondTax * 100).toFixed(3))}"></div>
      </div>
      <div class="hint">手續費＝成交金額 × 0.1425% × 折數，無條件捨去，不足最低收費者以最低計。代碼 00 開頭視為 ETF；00 開頭且結尾是 B（例如 00679B）視為債券 ETF，目前政府免徵證交稅，若恢復課徵（0.1%）改這裡即可。<br>修改設定只影響之後新增的交易；已記錄的手續費不會變。「成本計算方式」會立刻重算所有損益。</div>
      <div class="row-end" style="margin-top:12px"><button class="btn primary" data-act="saveSettings">儲存設定</button></div>
    </div>
    <div class="card">
      <h2>股票水位</h2>
      <div class="grid2" style="max-width:520px">
        <div class="field"><label for="sCap">操作本金（元）</label><input type="number" id="sCap" step="1000" min="0" value="${s.capital || ''}" placeholder="例如 1000000" inputmode="numeric"></div>
        <div class="field"><label for="sWarn">警戒線（%，0＝不顯示）</label><input type="number" id="sWarn" step="1" min="0" max="100" value="${s.warnLevel}"></div>
      </div>
      <div class="field"><label>也算進水位的 ETF（例如正 2 這類風險比較大的）</label>${etfChecks()}</div>
      <label class="hint" style="display:block;margin:2px 0 8px"><input type="checkbox" id="sCapPnl"${s.capitalPnl ? ' checked' : ''}> 總資金自動加上已實現損益（賺的錢留在帳戶裡可以再用）</label>
      <div class="hint" style="margin-bottom:8px">目前系統算出的持股成本（<span id="sysLabel">個股${wd.incl.length ? '＋' + esc(wd.incl.join('、')) : ''}</span>）：<b id="sysCost">${int(wd.holdCost)}</b>。勾選上面的 ETF 時這個數字會跟著變，記得按「儲存設定」才會生效。操作本金通常＝這個數字＋準備拿來買股票的現金。</div>
      <div class="hint">操作本金＝你拿來做個股（不含 ETF）的資金，不是銀行餘額，填一次就好。之後只有真的另外存錢進去或領錢出來時，才需要改這個數字。<br>水位＝持股成本 ÷ 總資金。總資金＝操作本金（＋已實現損益）。</div>
      <div class="row-end" style="margin-top:12px"><button class="btn primary" data-act="saveSettings">儲存設定</button></div>
    </div>
    <div class="card">
      <h2>匯入資料</h2>
      <div class="hint" style="margin-bottom:10px">可以選這幾種檔案，系統會自動判斷：<br>
        ・<b>舊版股票帳的 Google 試算表</b>（檔案 → 下載 → Microsoft Excel）：交易、手動損益、設定全部搬過來，重複匯入不會變兩份。<br>
        ・<b>券商對帳 Excel／CSV</b>：每個月份分頁都會讀；需要「股票代碼、交易類型、交易日期、價格、數量」欄位，手續費欄可有可無。<br>
        ・<b>本 App 的備份檔</b>（.json）。</div>
      <div class="row-end" style="justify-content:flex-start">
        <span class="btn primary filebtn">選擇檔案…<input type="file" id="impFile" accept=".xlsx,.xls,.csv,.tsv,.txt,.json"></span>
      </div>
      <details style="margin-top:12px"><summary class="hint" style="cursor:pointer">或是直接貼上表格</summary>
        <textarea class="csv" id="csvText" style="margin-top:8px" placeholder="股票代碼,交易類型,交易日期,價格,數量,手續費&#10;0050,定期定額買進,2026/8/3,102,48,1"></textarea>
        <div class="row-end" style="margin-top:8px"><button class="btn" data-act="previewImport">預覽</button></div>
      </details>
      <div id="importPreview" style="margin-top:12px">${importPreviewHtml()}</div>
    </div>
    <div class="card">
      <h2>備份</h2>
      <div class="hint" style="margin-bottom:10px">把全部交易與設定下載成一個檔案，自己存到雲端硬碟或電腦。要還原時，在上面「匯入資料」選這個檔案即可（同一筆會覆蓋，不會重複）。</div>
      <button class="btn" data-act="backup">下載備份（${S.trades.length} 筆交易）</button>
    </div>
    <div class="note" style="text-align:center;margin:8px 0 20px">股票帳 v2</div>`;
}

function importPreviewHtml() {
  const p = S.importRows; if (!p) return '';
  if (p.loading) return `<div class="sk" style="height:60px"></div>`;
  if (p.err) return `<div class="banner">${esc(p.err)}</div>`;
  if (p.kind === 'legacy' || p.kind === 'backup') {
    const exist = new Set(S.trades.map(t => t.id)), over = p.trades.filter(t => exist.has(t.id)).length;
    return `<div class="hint" style="margin-bottom:8px">${p.kind === 'legacy' ? '偵測到<b>舊版股票帳試算表</b>' : `<b>備份檔</b>${p.exportedAt ? '（' + esc(new Date(p.exportedAt).toLocaleString('zh-TW', { hour12: false })) + '）' : ''}`}：
      共 <b>${p.trades.length}</b> 筆交易${over ? `，其中 ${over} 筆已經存在（會用檔案的內容覆蓋）` : ''}${p.bad ? `，<span class="up">${p.bad} 列讀不懂已略過</span>` : ''}。</div>
      ${previewTable(p.trades)}
      ${p.settings ? `<label class="hint" style="display:block;margin-top:10px"><input type="checkbox" id="impSettings" checked> 一併套用檔案裡的設定（手續費折數、操作本金等）</label>` : ''}
      <div class="row-end" style="margin-top:10px"><button class="btn primary" data-act="doImport">匯入這 ${p.trades.length} 筆</button></div>`;
  }
  const k = p.ok.length ? excelPnlPicks(p.ok, S.trades, S.settings.method).length : 0;
  return `<div class="hint" style="margin-bottom:8px">可匯入 <b>${p.ok.length}</b> 筆${p.sheets && p.sheets.length && (p.sheets.length > 1 || p.sheets[0].name) ? `（${p.sheets.map(x => esc(x.name) + ' ' + x.n).join('、')}）` : ''}${p.dup ? `，略過重複 ${p.dup} 筆` : ''}${p.bad ? `，<span class="up">無法辨識 ${p.bad} 列</span>` : ''}</div>
    ${p.ok.length ? `${previewTable(p.ok)}
    ${k ? `<label class="hint" style="display:block;margin-top:10px"><input type="checkbox" id="useExcelPnl" checked> 有 <b>${k}</b> 筆賣出找不到買進紀錄，沿用 Excel 的損益欄當手動損益</label>` : ''}
    <div class="row-end" style="margin-top:10px"><button class="btn primary" data-act="doImport">匯入這 ${p.ok.length} 筆</button></div>` : ''}`;
}
function previewTable(list) {
  return `<div class="scroll"><table><thead><tr><th>日期</th><th>股票</th><th>類型</th><th class="num">價格</th><th class="num">數量</th><th class="num">手續費</th><th class="num">證交稅</th></tr></thead>
    <tbody>${list.slice(0, 12).map(t => `<tr><td>${esc(t.date)}</td><td>${esc(t.code)} ${esc(t.name)}</td><td>${esc(t.type)}</td><td class="num">${num2(t.price)}</td><td class="num">${int(t.qty)}</td><td class="num">${num2(t.fee)}</td><td class="num">${num2(t.tax)}</td></tr>`).join('')}</tbody></table></div>
    ${list.length > 12 ? `<div class="note">只顯示前 12 筆</div>` : ''}`;
}
function doImport() {
  const p = S.importRows; if (!p) return;
  S.importRows = null;
  if (p.kind === 'legacy' || p.kind === 'backup') {
    const useSet = p.settings && F('impSettings') && F('impSettings').checked;
    St.bulk(p.trades.map(t => ({ type: 'put', c: 'trades', obj: p.kind === 'backup' ? t : { ...t }, keepTime: p.kind === 'backup' && !!t.createdAt })));
    if (useSet) saveSettings(Object.fromEntries(Object.entries(p.settings).filter(([k]) => k in DEF)));
    S.f.month = null; S.anim = true;
    toast(`已匯入 ${p.trades.length} 筆${useSet ? '，並套用設定' : ''}`);
    return;
  }
  const list = p.ok;
  let used = 0;
  if (F('useExcelPnl') && F('useExcelPnl').checked) excelPnlPicks(list, S.trades, S.settings.method).forEach(i => { list[i].pnlManual = list[i].excelPnl; used++; });
  addTrades(list);
  S.f.month = null; S.anim = true;
  toast('已匯入 ' + list.length + ' 筆' + (used ? `，其中 ${used} 筆沿用 Excel 損益` : ''));
}

/* ---------- 新增／編輯表單 ---------- */
const curType = () => document.querySelector('input[name=type]:checked').value;
function openForm(id) {
  const t = id ? S.trades.find(x => x.id === id) : null;
  S.editing = t || null; S.feeTouched = false; S.autoName = ''; $('#sugg').hidden = true;
  $('#formTitle').textContent = t ? '編輯交易' : '新增交易';
  $('#delBtn').hidden = !t; $('#delBtn').textContent = '刪除';
  $('#saveNextBtn').hidden = !!t;
  document.querySelector(`input[name=type][value="${t ? t.type : '普通買進'}"]`).checked = true;
  F('fDate').value = t ? t.date : (S.lastDate || today());
  F('fCode').value = t ? t.code : ''; F('fName').value = t ? t.name : '';
  F('fPrice').value = t ? t.price : ''; F('fQty').value = t ? t.qty : '';
  F('fFee').value = t ? t.fee : ''; F('fTax').value = t ? t.tax : ''; F('fNote').value = t ? t.note : '';
  F('fPnl').value = t && t.pnlManual != null ? t.pnlManual : ''; F('fCostPx').value = '';
  const ov = $('#overlay'); ov.classList.remove('closing'); ov.hidden = false;
  document.body.style.overflow = 'hidden';
  updatePreview(!t);
  if (matchMedia('(min-width: 641px)').matches || t) setTimeout(() => F(t ? 'fPrice' : 'fCode').focus(), 60);
}
function closeForm() {
  const ov = $('#overlay');
  if (ov.hidden) return;
  $('#sugg').hidden = true; S.editing = null;
  document.body.style.overflow = '';
  if (reduced()) { ov.hidden = true; return; }
  ov.classList.add('closing');
  setTimeout(() => { ov.hidden = true; ov.classList.remove('closing'); }, 210);
}
// 用真正的計算流程「假裝」多這一筆賣出，看它的自動損益（會考慮日期先後與先進先出）
function estimateSell(code, date, price, qty, fee, tax) {
  const others = S.trades.filter(t => !S.editing || t.id !== S.editing.id);
  const hypo = { id: '__est__', date, code, name: '', type: '普通賣出', price, qty, fee, tax, note: '', pnlManual: null, seq: S.editing ? S.editing.seq : Date.now() };
  const row = compute(others.concat([hypo]), S.settings.method).rows.find(r => r.id === '__est__');
  return row ? { pnl: row.pnlAuto, ret: row.pnlAuto != null ? retOf(row.pnlAuto, row.cash - row.pnlAuto) : null } : null;
}
function priceWarn(code, price, excludeId) {
  if (!code || !(price > 0)) return '';
  const last = S.calc.rows.slice().reverse().find(r => r.code === code && r.id !== excludeId);
  if (!last) return '';
  const d = (price - last.price) / last.price;
  return Math.abs(d) > 0.15 ? `⚠ 和這檔上一筆價格（${num2(last.price)}，${last.date.slice(5).replace('-', '/')}）差了 ${d > 0 ? '+' : ''}${Math.round(d * 100)}%，確認有沒有輸錯` : '';
}
function updatePreview(auto) {
  const code = F('fCode').value.trim().toUpperCase(), type = curType();
  const price = parseFloat(F('fPrice').value), qty = parseFloat(F('fQty').value);
  if (auto && !S.feeTouched && price > 0 && qty > 0) {
    const f = calcFees(type, code, price, qty, S.settings);
    F('fFee').value = f.fee; F('fTax').value = f.tax;
  }
  if (auto && !(price > 0 && qty > 0) && !S.feeTouched) { F('fFee').value = ''; F('fTax').value = ''; }
  const lines = [];
  if (price > 0 && qty > 0) {
    const amt = price * qty, fee = Number(F('fFee').value) || 0, tax = Number(F('fTax').value) || 0;
    const cash = isSell(type) ? amt - fee - tax : -(amt + fee);
    lines.push(`成交金額 ${num2(amt)}　→　現金流 <b>${num2(cash)}</b>`);
  }
  const p = S.calc.pos[code];
  if (code) lines.push(p && p.shares > 0 ? `目前庫存 ${int(p.shares)} 股，平均成本 ${num2(p.cost / p.shares)}` : '目前沒有這檔的庫存');
  if (code && isBondEtf(code) && isSell(type)) lines.push('<span class="muted">債券 ETF：證交稅依設定（目前免徵）</span>');
  const sell = isSell(type);
  $('#pnlBox').hidden = !sell;
  if (sell && price > 0 && qty > 0 && code && F('fDate').value) {
    const est = estimateSell(code, F('fDate').value, price, qty, Number(F('fFee').value) || 0, Number(F('fTax').value) || 0);
    lines.push(!est || est.pnl == null
      ? '找不到足夠的買進紀錄，沒辦法預估損益；可以在下面手動填'
      : `預估損益 <b class="${pnlCls(est.pnl)}">${signed(est.pnl)}</b>（${pct(est.ret)}，依${S.settings.method === 'fifo' ? '先進先出' : '平均成本'}自動算）`);
  }
  const pw = priceWarn(code, price, S.editing && S.editing.id);
  if (pw) lines.push(`<span class="pw">${pw}</span>`);
  $('#preview').innerHTML = lines.join('<br>') || '填入價格與數量後會顯示現金流';
}
function saveForm(keepOpen) {
  const form = F('form');
  if (!form.reportValidity()) return;
  const t = {
    date: F('fDate').value, code: F('fCode').value.trim().toUpperCase(), name: F('fName').value.trim(),
    type: curType(), price: parseFloat(F('fPrice').value), qty: parseFloat(F('fQty').value),
    fee: Number(F('fFee').value) || 0, tax: Number(F('fTax').value) || 0, note: F('fNote').value.trim(),
    pnlManual: null,
  };
  if (!isSell(t.type)) t.tax = 0;
  else if (F('fPnl').value !== '') t.pnlManual = Number(F('fPnl').value);
  const editing = S.editing;
  let saved;
  if (editing) saved = updateTrade(editing, t);
  else saved = St.put('trades', { ...t, seq: Date.now() });
  S.lastDate = t.date;
  S.flashId = saved && saved.id;
  if (S.f.month) S.f.month = t.date.slice(0, 7);   // 讓剛新增的那筆出現在明細裡
  toast(editing ? '已更新' : '已新增 ' + t.code + ' ' + t.type);
  if (navigator.vibrate) navigator.vibrate(12);
  if (keepOpen && !editing) {
    F('fCode').value = ''; F('fName').value = ''; F('fPrice').value = ''; F('fQty').value = '';
    F('fFee').value = ''; F('fTax').value = ''; F('fNote').value = ''; F('fPnl').value = ''; S.feeTouched = false;
    updatePreview(true); F('fCode').focus();
  } else closeForm();
  scheduleRender();
}

/* ---------- 外觀（深淺色） ---------- */
const THEMES = { auto: '跟隨系統', light: '淺色', dark: '深色' };
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z"/></svg>',
};
// 設定頁的預覽小色塊（刻意寫死兩種主題的顏色，才看得出差別）
const THEME_SWATCH = {
  auto: '<i style="background:#f4f4f2"></i><i style="background:#121211"></i>',
  light: '<i style="background:#f4f4f2"></i><i style="background:#fcfcfb;border-left:6px solid #2a78d6"></i>',
  dark: '<i style="background:#121211"></i><i style="background:#1a1a19;border-left:6px solid #3987e5"></i>',
};
const sysDark = matchMedia('(prefers-color-scheme: dark)');
function getTheme() { const t = localStorage.getItem('stockapp:theme'); return t === 'light' || t === 'dark' ? t : 'auto'; }
const isDark = () => { const t = getTheme(); return t === 'dark' || (t === 'auto' && sysDark.matches); };
let themeT;
function applyTheme(t, animate) {
  const root = document.documentElement;
  if (animate && !reduced()) { root.classList.add('theming'); clearTimeout(themeT); themeT = setTimeout(() => root.classList.remove('theming'), 420); }
  if (t === 'auto') { localStorage.removeItem('stockapp:theme'); root.removeAttribute('data-theme'); }
  else { localStorage.setItem('stockapp:theme', t); root.setAttribute('data-theme', t); }
  setBarColor();
  const b = F('themeBtn');
  b.innerHTML = THEME_ICON[t];
  b.title = `外觀：${THEMES[t]}（點一下切換）`; b.setAttribute('aria-label', b.title);
  document.querySelectorAll('[data-theme-pick]').forEach(x => x.setAttribute('aria-pressed', x.dataset.themePick === t));
}
F('themeBtn').addEventListener('click', () => {
  const order = ['auto', 'light', 'dark'], next = order[(order.indexOf(getTheme()) + 1) % 3];
  applyTheme(next, true);
  toast('外觀：' + THEMES[next] + (next === 'auto' ? `（目前${sysDark.matches ? '深色' : '淺色'}）` : ''));
});
// 風格（玻璃／經典）
const STYLES = { glass: '玻璃', classic: '經典' };
const STYLE_SWATCH = {
  glass: '<i style="background:radial-gradient(circle at 20% 20%,#9db4ff,transparent 60%),radial-gradient(circle at 90% 90%,#f7a8d0,transparent 60%),#e8ecf8;display:grid;place-items:center"><b style="width:60%;height:55%;border-radius:6px;background:rgba(255,255,255,.55);border:1px solid #fff"></b></i>',
  classic: '<i style="background:#f4f4f2;display:grid;place-items:center"><b style="width:60%;height:55%;border-radius:6px;background:#fcfcfb;border:1px solid #e4e3df"></b></i>',
};
function getStyle() { return localStorage.getItem('stockapp:style') === 'classic' ? 'classic' : 'glass'; }
// 手機瀏覽器上方狀態列的顏色
function setBarColor() {
  const g = getStyle() === 'glass', d = isDark();
  F('themeColor').setAttribute('content', g ? (d ? '#0d1020' : '#eef0f6') : (d ? '#121211' : '#f4f4f2'));
}
function applyStyle(v, animate) {
  const root = document.documentElement;
  if (animate && !reduced()) { root.classList.add('theming'); clearTimeout(themeT); themeT = setTimeout(() => root.classList.remove('theming'), 420); }
  localStorage.setItem('stockapp:style', v);
  root.setAttribute('data-style', v);
  setBarColor();
  document.querySelectorAll('[data-style-pick]').forEach(x => x.setAttribute('aria-pressed', x.dataset.stylePick === v));
}
sysDark.addEventListener('change', () => { if (getTheme() === 'auto') applyTheme('auto', true); });
applyTheme(getTheme(), false);
applyStyle(getStyle(), false);

/* ---------- 事件 ---------- */
$('#tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b && b.dataset.view !== S.view) go(b.dataset.view); });
$('#addBtn').addEventListener('click', () => openForm());
$('#cancelBtn').addEventListener('click', closeForm);
$('#overlay').addEventListener('mousedown', e => { if (e.target.id === 'overlay') closeForm(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#overlay').hidden) closeForm(); });
$('#form').addEventListener('submit', e => { e.preventDefault(); saveForm(false); });
$('#saveNextBtn').addEventListener('click', () => saveForm(true));
$('#typeseg').addEventListener('change', () => updatePreview(true));
// 名稱：只在「空的」或「還是上次自動帶入的」時才跟著代碼換，手動打的名稱不會被蓋掉
function syncName() {
  const n = codeNames()[F('fCode').value.trim().toUpperCase()] || '';
  const cur = F('fName').value;
  if (!cur || cur === S.autoName) { F('fName').value = n; S.autoName = n; }
}
function knownStocks() {
  const names = codeNames(), last = {};
  S.calc.rows.forEach(r => { last[r.code] = r.date; });
  return Object.keys(names).sort((a, b) => last[a] < last[b] ? 1 : last[a] > last[b] ? -1 : 0).map(c => ({ code: c, name: names[c] }));
}
function showSugg() {
  const box = $('#sugg'), raw = F('fCode').value.trim(), q = raw.toUpperCase();
  let list = knownStocks();
  if (q) list = list.filter(x => x.code.startsWith(q) || x.name.includes(raw));
  list = list.slice(0, 8);
  if (!list.length || (list.length === 1 && list[0].code === q)) { box.hidden = true; return; }
  box.innerHTML = list.map(x => `<button type="button" data-code="${esc(x.code)}" data-name="${esc(x.name)}"><span>${esc(x.code)}</span><small>${esc(x.name)}</small></button>`).join('');
  box.hidden = false;
}
function pickStock(code, name) {
  F('fCode').value = code; F('fName').value = name; S.autoName = name;
  $('#sugg').hidden = true; updatePreview(true); F('fPrice').focus();
}
F('fCode').addEventListener('input', () => { syncName(); showSugg(); updatePreview(true); });
F('fCode').addEventListener('focus', showSugg);
F('fCode').addEventListener('click', showSugg);
F('fCode').addEventListener('change', () => { syncName(); updatePreview(true); });
$('#sugg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) pickStock(b.dataset.code, b.dataset.name); });
F('form').addEventListener('focusin', e => { if (e.target.id !== 'fCode' && !e.target.closest('#sugg')) $('#sugg').hidden = true; });
document.addEventListener('click', e => { if (!e.target.closest('#sugg') && e.target.id !== 'fCode') $('#sugg').hidden = true; });
['fPrice', 'fQty'].forEach(id => F(id).addEventListener('input', () => updatePreview(true)));
F('fDate').addEventListener('change', () => updatePreview(false));
F('fCostPx').addEventListener('input', () => {
  const c = parseFloat(F('fCostPx').value), price = parseFloat(F('fPrice').value), qty = parseFloat(F('fQty').value);
  if (c >= 0 && price > 0 && qty > 0) F('fPnl').value = Math.round(price * qty - (Number(F('fFee').value) || 0) - (Number(F('fTax').value) || 0) - c * qty);
});
['fFee', 'fTax'].forEach(id => F(id).addEventListener('input', () => { S.feeTouched = true; updatePreview(false); }));
$('#delBtn').addEventListener('click', () => {
  const b = $('#delBtn');
  if (b.textContent !== '確定刪除？') { b.textContent = '確定刪除？'; return; }
  deleteTrade(S.editing.id); closeForm(); toast('已刪除');
});

const main = $('#main');
main.addEventListener('click', async e => {
  const tp = e.target.closest('[data-theme-pick]'); if (tp) return applyTheme(tp.dataset.themePick, true);
  const sp = e.target.closest('[data-style-pick]'); if (sp) return applyStyle(sp.dataset.stylePick, true);
  const ed = e.target.closest('[data-edit]'); if (ed) return openForm(ed.dataset.edit);
  const gt = e.target.closest('[data-goto]'); if (gt) return go(gt.dataset.goto);
  const rg = e.target.closest('[data-range]'); if (rg) { S.cum.range = rg.dataset.range; S.anim = true; return render(); }
  const sb = e.target.closest('[data-stock]'); if (sb) { S.sel = S.sel === sb.dataset.stock ? null : sb.dataset.stock; return render(); }
  const mb = e.target.closest('[data-metric]'); if (mb) { S.rep.metric = mb.dataset.metric; S.anim = true; return render(); }
  const act = e.target.closest('[data-act]'); if (!act) return;
  const a = act.dataset.act;
  if (a === 'saveSettings') {
    const v = id => parseFloat(F(id).value);
    const s = { discount: v('sDisc') / 10, minFee: v('sMin'), dcaFee: v('sDca'), stockTax: v('sStax') / 100, etfTax: v('sEtax') / 100, bondTax: (F('sBtax').value === '' ? 0 : v('sBtax')) / 100,
      method: F('sMethod').value, capital: F('sCap').value === '' ? 0 : v('sCap'), capitalPnl: F('sCapPnl').checked ? 1 : 0, warnLevel: F('sWarn').value === '' ? 0 : v('sWarn'),
      waterEtf: [...document.querySelectorAll('.etfck:checked')].map(x => x.value).join(',') };
    if (Object.values(s).some(x => typeof x === 'number' && (isNaN(x) || x < 0))) return toast('請檢查數字欄位', true);
    saveSettings(s); toast('設定已儲存');
  } else if (a === 'previewImport') {
    S.importRows = buildImportText(F('csvText').value, S.trades, S.settings);
    $('#importPreview').innerHTML = importPreviewHtml();
  } else if (a === 'doImport') {
    doImport();
  } else if (a === 'backup') {
    download(`股票帳備份-${today()}.json`, backupJson(S.trades, St.get('settings', 'main') || {}));
    toast('已下載備份');
  } else if (a === 'signout') {
    await St.signOut();
  }
});
main.addEventListener('change', async e => {
  if (e.target.classList && e.target.classList.contains('etfck')) {          // 勾選 ETF 時，即時預覽持股成本（還沒儲存）
    const list = [...document.querySelectorAll('.etfck:checked')].map(x => x.value);
    $('#sysLabel').textContent = '個股' + (list.length ? '＋' + list.join('、') : '');
    $('#sysCost').textContent = int(waterData(list).holdCost);
    return;
  }
  const f = e.target.dataset.f; if (f) { S.f[f] = e.target.value; render(); }
  if (e.target.dataset.rep === 'year') { S.rep.year = e.target.value; S.anim = true; render(); }
  if (e.target.id === 'impFile' && e.target.files[0]) {
    const file = e.target.files[0]; e.target.value = '';
    S.importRows = { loading: true }; $('#importPreview').innerHTML = importPreviewHtml();
    try { S.importRows = await readImportFile(file, S.trades, S.settings); }
    catch (err) { S.importRows = { err: '讀不了這個檔案：' + (err.message || err) }; }
    const box = $('#importPreview'); if (box) { box.innerHTML = importPreviewHtml(); box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  }
});

let lastW = innerWidth, rzT;
addEventListener('resize', () => {
  moveInk();
  clearTimeout(rzT);
  rzT = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 20) { lastW = innerWidth; if ($('#overlay').hidden) render(); } }, 180);   // 轉橫向時重畫圖表
});

/* ---------- 啟動 ---------- */
St.onError(e => { console.error(e); toast('同步發生問題：' + (e.code || e.message || e), true); });
St.subscribe(refresh);
render();
St.init(user => {
  const gate = $('#gate');
  if (St.status.mode === 'cloud' && !user) {
    $('#gateMsg').textContent = '登入後，手機和電腦的資料會自動同步。';
    $('#signinBtn').hidden = false;
    gate.classList.remove('hide');
    return;
  }
  S.anim = true;
  gate.classList.add('hide');
}).catch(e => {
  $('#gateMsg').textContent = '啟動失敗：' + (e.message || e) + '（第一次開啟需要網路）';
});
$('#signinBtn').addEventListener('click', async () => {
  try { await St.signIn(); } catch (e) { toast('登入失敗：' + (e.code || e.message), true); }
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
