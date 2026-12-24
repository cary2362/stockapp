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
// raw：一定顯示真正的數字（筆數、手續費設定、正在輸入的交易）；
// 畫面上的金額、股數用下面的 num2／int／signed，開啟「隱藏金額」時會變成 ••••
const raw = {
  num2: n => (n == null || isNaN(n)) ? '' : Number(Number(n).toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 }),
  int: n => (n == null || isNaN(n)) ? '' : Math.round(n).toLocaleString('en-US'),
  signed: n => (n > 0 ? '+' : '') + raw.int(n),
};
const MASK = '••••';
const masked = f => n => (S.hide && n != null && !isNaN(n) ? MASK : f(n));
const num2 = masked(raw.num2), int = masked(raw.int), signed = masked(raw.signed);
const pad2 = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const pnlCls = n => n > 0 ? 'up' : n < 0 ? 'down' : '';
const pct = r => r == null || !isFinite(r) ? '–' : (r > 0 ? '+' : '') + (r * 100).toFixed(2) + '%';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const FMT = { int, signed, pct, n: raw.int };        // n＝筆數，不用隱藏
const counter = (v, fmt) => S.hide && (fmt === 'int' || fmt === 'signed') ? FMT[fmt](v) : `<span data-count="${v}" data-fmt="${fmt}">${FMT[fmt](v)}</span>`;

const VERSION = '2.5.2';                    // 和 sw.js、index.html 的版本號一起改
const VIEWS = ['overview', 'records', 'report', 'hold', 'settings'];   // 順序＝分頁列的順序，決定換頁往哪邊滑
const svg = d => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>'),
  cal: svg('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M4 4l16 16M9.6 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M6.2 7.4A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9M10 10a3 3 0 0 0 4 4"/>'),
  ok: svg('<path d="M5.5 12.5l4.2 4.2L18.5 8"/>'),
  warn: svg('<path d="M12 6v7.5M12 17.5h.01"/>'),
  del: svg('<path d="M5 7.5h14M9.5 7.5V5h5v2.5M7 7.5l.8 11.5h8.4L17 7.5"/>'),
};

const S = {
  trades: [], settings: { ...DEF }, calc: { rows: [], pos: {} },
  view: VIEWS.includes(localStorage.getItem('stockapp:view')) ? localStorage.getItem('stockapp:view') : 'overview',
  f: { month: null, type: '', q: '', keepMonth: null },
  rep: { year: null, metric: 'pnl' },
  cum: { range: 'all' },
  sel: null,             // 正在看明細卡的股票代碼
  folds: new Set(),      // 已展開的說明、明細
  hide: localStorage.getItem('stockapp:hide') === '1',
  editing: null, feeTouched: false, autoName: '', importRows: null, lastDate: null, flashId: null,
  anim: 'page',          // 下一次繪製要播的動畫：'page' 整頁進場、'chart' 只播圖表、'' 不播
};

// 頂部膠囊：從螢幕上緣落下、展開；點一下可以提早收起
let toastTimer;
function toast(msg, { err = false, kind = err ? 'warn' : 'ok', action = '', onAction = null } = {}) {
  const root = $('#toast'), again = !!root.querySelector('.toast:not(.out)');      // 前一則還在時直接換內容，不重新落下
  const el = document.createElement('div');
  el.className = `toast ${kind}${again ? ' again' : ''}`;
  el.innerHTML = `<div class="island"><i>${ICON[kind]}</i><span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}</div>`;
  root.replaceChildren(el);
  const hide = () => { if (el.classList.contains('out')) return; el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  el.addEventListener('click', e => { if (e.target.closest('button')) onAction(); hide(); });
  clearTimeout(toastTimer); toastTimer = setTimeout(hide, action ? 6000 : err ? 5000 : 2600);
}

/* ---------- 股名對照表（上市、上櫃、興櫃、ETF；資料在 data/stocks.json） ---------- */
let NAMES = {};
fetch('data/stocks.json').then(r => r.json()).then(d => { NAMES = d.names || {}; if (St.status.ready) refresh(); }).catch(() => {});   // 讀不到也沒關係，股名可以自己填
// 自己記過的名稱優先，沒有才用對照表
const nameFor = code => codeNames()[code] || NAMES[code] || '';

/* ---------- 資料 ---------- */
function refresh() {
  S.trades = St.all('trades');
  S.settings = { ...DEF, ...(St.get('settings', 'main') || {}) };
  delete S.settings.id; delete S.settings.createdAt; delete S.settings.updatedAt;
  S.calc = compute(S.trades, S.settings.method);
  // 沒填股名的交易（例如匯入的）只在顯示時補上，不改存檔的資料
  Object.values(S.calc.pos).forEach(p => { if (!p.name) p.name = NAMES[p.code] || ''; });
  S.calc.rows.forEach(r => { if (!r.name) r.name = S.calc.pos[r.code].name; });
  updateSync();
  scheduleRender();
}
function updateSync() {
  const el = $('#sync'), st = St.status;
  const [k, label, title] = st.mode === 'local' ? ['off', '本機', '本機模式（資料只存在這台裝置）']
    : !st.online ? ['off', '離線', '離線中：記帳會先存在手機，連線後自動上傳']
      : st.pending ? ['pending', '上傳中', '同步中…'] : ['ok', '已同步', '已同步到雲端'];
  el.className = 'sync ' + k; el.title = title;
  if (el.lastElementChild.textContent !== label) el.lastElementChild.textContent = label;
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
let rafId = 0, lastHtml = null;
function scheduleRender() { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; render(); }); }
function go(view) {
  const dir = Math.sign(VIEWS.indexOf(view) - VIEWS.indexOf(S.view));
  if (view !== 'records') endSearch();
  S.view = view; S.anim = 'page'; S.flashId = null; localStorage.setItem('stockapp:view', view);
  render(dir); window.scrollTo(0, 0);
}
const VIEW_FN = { overview: () => viewOverview(), records: () => viewRecords(), report: () => viewReport(), hold: () => viewHold(), settings: () => viewSettings() };
// dir：換分頁的方向（1＝往右邊的分頁、-1＝往左、0＝同一頁更新）
function render(dir = 0) {
  const m = $('#main');
  if (!St.status.ready) { m.innerHTML = skeleton(); lastHtml = null; return; }
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.view === S.view));
  document.body.dataset.view = S.view;
  moveInk();
  const still = reduced(), anim = still ? '' : S.anim, slide = dir && !still;
  S.anim = '';
  if (S.view === 'records' && !anim && !dir && $('#recList')) paintRecords();      // 只換清單，搜尋框不會被打斷
  else {
    const html = VIEW_FN[S.view]();
    if (anim || dir || html !== lastHtml) {          // 內容沒變就不重畫（例如只有同步狀態改變）
      if (slide) leavePage(m, dir);
      m.className = `${S.view}${anim ? ' anim' : ''}${anim === 'page' && !slide ? ' enter' : ''}${slide ? ' slide' : ''}`;
      m.style.setProperty('--sx', dir * 32 + 'px');
      m.innerHTML = lastHtml = html;
      placeInks(m);
      if (S.view === 'overview') { bindCum(); rollHero(anim === 'page'); }
      if (S.view === 'report') bindChart();
      if (S.view === 'hold') bindHold();
      if (anim === 'page') countUp(m);
    }
  }
  if (S.sel) { paintStock(); const row = rowOf(S.sel); if (row && layer) row.classList.add('lifted'); }
  if (S.flashId) { const r = document.querySelectorAll(`:is(#main, #stock) [data-row="${CSS.escape(S.flashId)}"]`); if (r.length) { r.forEach(x => x.classList.add('flash')); S.flashId = null; } }
}
// 直接改了畫面上的一小塊之後，讓 lastHtml 跟上，下次更新才不會整頁重畫
const syncHtml = () => { lastHtml = VIEW_FN[S.view](); };
// 只換掉畫面上的某一塊（切換圖表時，其他東西和切換鈕都留在原地）
function repaint(sel) {
  const t = document.createElement('template');
  t.innerHTML = lastHtml = VIEW_FN[S.view]();
  const next = t.content.querySelector(sel);
  $('#main').querySelector(sel).replaceWith(next);
  if (!reduced()) next.classList.add('anim');
}
// 換分頁時，把舊內容搬到一個暫時的圖層，往反方向滑出去再移除
function leavePage(m, dir) {
  const r = m.getBoundingClientRect(), g = document.createElement('div');
  g.className = 'ghost ' + [...m.classList].filter(c => !['anim', 'enter', 'slide'].includes(c)).join(' ');
  g.setAttribute('aria-hidden', 'true');
  g.style.cssText = `top:${r.top}px;left:${r.left}px;width:${r.width}px`;
  g.append(...m.childNodes);
  g.querySelectorAll('[id]:not(linearGradient)').forEach(x => x.removeAttribute('id'));
  document.querySelectorAll('.ghost').forEach(x => x.remove());
  document.body.append(g);
  g.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-16 * dir}px)`, opacity: 0 }], { duration: 140, easing: 'cubic-bezier(.4, 0, 1, 1)', fill: 'forwards' })
    .finished.catch(() => {}).then(() => g.remove());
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
/* 滾動數字：每一位是一條 0～9 的直條，改 --d 就會滾到新的數字（參考 Motion Primitives 的 Sliding Number）。
   位數從右邊對齊，千分位逗號和正負號直接換掉 */
const isDigit = c => c >= '0' && c <= '9';
function rollCell(c, k) {
  const el = document.createElement('span');
  if (isDigit(c)) { el.className = 'rd'; el.innerHTML = `<span class="rc" style="--d:${c};--k:${k}">${[...'0123456789'].map(x => `<i>${x}</i>`).join('')}</span>`; }
  else el.textContent = c;
  return el;
}
function rollTo(el, text) {
  if (reduced() || S.hide) { el.textContent = text; return; }
  let box = el.querySelector('.roll');
  if (!box) {
    const old = el.textContent;
    el.innerHTML = '<span class="sr"></span><span class="roll" aria-hidden="true"></span>';
    box = el.querySelector('.roll');
    box.append(...[...old].map((c, i) => rollCell(c, old.length - 1 - i)));
  }
  el.querySelector('.sr').textContent = text;
  while (box.children.length > text.length) box.firstElementChild.remove();
  const sets = [];
  for (let k = 0; k < text.length; k++) {                // k＝從右邊數第幾位
    const c = text[text.length - 1 - k];
    let cell = box.children[box.children.length - 1 - k];
    if (!cell || cell.classList.contains('rd') !== isDigit(c)) {
      const fresh = rollCell(isDigit(c) ? '0' : c, k);
      if (cell) cell.replaceWith(fresh); else box.prepend(fresh);
      cell = fresh;
    }
    if (isDigit(c)) sets.push([cell.firstElementChild, c]); else cell.textContent = c;
  }
  void box.offsetWidth;                                  // 新加的位數先停在 0，再一起滾
  sets.forEach(([rc, c]) => rc.style.setProperty('--d', c));
}
// 大卡的累計損益：進到總覽時從 0 滾上來；記帳、刪除、復原之後，等面板收好再從舊的數字滾過去
let heroAt = null;
function rollHero(enter) {
  const el = $('#heroNum'); if (!el) return;
  const to = Number(el.dataset.v), from = enter ? 0 : heroAt;
  if (S.hide || reduced() || from == null || from === to) { heroAt = to; return; }
  el.textContent = raw.signed(from);
  const run = () => { if (!el.isConnected) return; heroAt = to; rollTo(el, raw.signed(to)); };
  if (enter) requestAnimationFrame(run); else afterSheet(run);
}
// 記好一筆後，一道光沿著大卡的邊框繞一圈
function beam() {
  const card = $('.hero.stat');
  if (!card || reduced()) return;
  card.querySelectorAll('.beam').forEach(x => x.remove());
  const el = document.createElement('span');
  el.className = 'beam';
  el.addEventListener('animationend', () => el.remove());
  card.prepend(el);
}
// 切換鈕的白底：滑到目前選的那一顆
function placeInk(seg) {
  const b = seg.querySelector('[aria-pressed="true"]'), ink = seg.querySelector('.ink');
  if (b && ink) { ink.style.width = b.offsetWidth + 'px'; ink.style.transform = `translateX(${b.offsetLeft}px)`; }
}
const placeInks = root => root.querySelectorAll('.seg').forEach(placeInk);
function pressSeg(b) {
  const seg = b.closest('.seg');
  seg.classList.add('live');                             // 第一次擺位置不用滑，按過之後才有動畫
  seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  placeInk(seg);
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
// 收合的內容：「？」說明和明細表共用
const isOpen = k => S.folds.has(k);
const help = k => `<button type="button" class="help" data-fold="${k}" aria-expanded="${isOpen(k)}" aria-controls="fold-${k}" aria-label="說明">?</button>`;
const fold = (k, html) => `<div class="fold${isOpen(k) ? ' open' : ''}" id="fold-${k}"><div>${html}</div></div>`;
const note = (k, html) => fold(k, `<div class="note">${html}</div>`);
function toggleFold(k) {
  const on = !isOpen(k);
  if (on) S.folds.add(k); else S.folds.delete(k);
  $('#fold-' + k).classList.toggle('open', on);
  main.querySelectorAll(`[data-fold="${k}"]`).forEach(b => b.setAttribute('aria-expanded', on));
  syncHtml();
}
const tile = (k, v, cls, sub) => `<div class="tile"><div class="k">${k}</div><div class="v ${cls || ''}">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
const chartW = () => Math.max(300, Math.min(1000, Math.round(($('#main').clientWidth || 360) - 66)));
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}
function compact(v) {
  if (S.hide) return Math.abs(v) < 1e-9 ? '0' : '';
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
  return codes.map(c => `<label class="check"><input type="checkbox" class="etfck" value="${esc(c)}"${saved.includes(c) ? ' checked' : ''}><span>${esc(c)} ${esc(names[c] || '')}</span></label>`).join('');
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
    return `<div class="card water" id="water"><h2>股票水位（不含 ETF）</h2>
      <div class="hint" style="margin-bottom:10px">水位＝目前持股成本 ÷ 總資金，看你有多少比例的錢已經放在股票上。先填一次「操作本金」（拿來操作個股的資金，不含 ETF 的錢），這裡就會出現比例圖。</div>
      <div class="sub" style="margin:0 0 12px">目前系統算出的持股成本（個股${w.incl.length ? '＋' + esc(w.incl.join('、')) : ''}）：<b>${int(w.holdCost)}</b>${w.holds.length ? '（' + w.holds.map(h => esc(h.code)).join('、') + '）' : ''}</div>
      <button type="button" class="btn primary" data-panel="water">填寫操作本金</button></div>`;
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
  return `<div class="card water" id="water">
    <div class="cardhead"><h2>股票水位<small>${w.incl.length ? '個股＋' + esc(w.incl.join('、')) : '不含 ETF'}</small></h2>${help('water-note')}
      <span class="big ${over ? 'wover' : ''}">${w.pct == null ? '–' : w.pct.toFixed(1) + '%'}</span></div>
    ${note('water-note', `只算個股${w.incl.length ? '和你勾選的 ETF' : ''}：其他代碼 00 開頭的 ETF 不計入持股，也不計入已實現損益。持股用「買進成本」，不是現在的市價。很久以前買、沒記錄的股票不會算進來，水位會偏低；可以用「＋ 新增交易」補一筆當時的買進（價格填成本均價、手續費填 0）。`)}
    <div class="sub">${over ? '⚠ 已超過警戒線　' : ''}持股成本 ${int(w.holdCost)} ／ 總資金 ${int(w.total)}${S.settings.capitalPnl ? `（本金 ${int(w.cap)} ${w.realized < 0 ? '−' : '＋'} 已實現損益 ${int(Math.abs(w.realized))}）` : ''}</div>
    ${w.holdCost > w.total ? `<div class="banner">持股成本比總資金還多，請到「設定」確認操作本金有沒有填少，或漏記了入金。</div>` : ''}
    <div class="wwrap"><div class="wbar" role="img" aria-label="股票水位 ${w.pct == null ? '' : w.pct.toFixed(1) + '%'}">${bar}</div>${line}</div>
    ${segs.length ? `<button type="button" class="more-btn" data-fold="water" aria-expanded="${isOpen('water')}" aria-controls="fold-water"><span>各檔明細</span><small>${w.holds.length} 檔持股＋現金</small>${ICON.down}</button>
      ${fold('water', `<div class="scroll"><table class="wlegend"><thead><tr><th></th><th>項目</th><th class="num">股數</th><th class="num">成本／金額</th><th class="num">佔總資金</th></tr></thead><tbody>${rows}</tbody></table></div>`)}` : `<div class="empty" style="padding:12px 0">目前沒有持有個股，水位是 0%。</div>`}
  </div>`;
}

/* ---------- 總覽 ---------- */
function sumSells(list) {
  let pnl = 0, basis = 0, n = 0, win = 0;
  list.forEach(r => { if (isSell(r.type) && r.pnl != null) { pnl += r.pnl; if (r.basis > 0) basis += r.basis; n++; if (r.pnl > 0) win++; } });
  return { pnl, basis, ret: retOf(pnl, basis), n, win };
}
// 大卡右邊的水位圓環（沒填操作本金就不顯示）；點一下捲到水位卡片
function waterRing() {
  const w = waterData();
  if (!(w.cap > 0) || w.pct == null) return '';
  const over = w.warn > 0 && w.pct >= w.warn, p = Math.max(0, Math.min(100, w.pct));
  return `<button type="button" class="ring${over ? ' over' : ''}" data-act="toWater" aria-label="股票水位 ${w.pct.toFixed(1)}%${over ? '，已超過警戒線' : ''}，看明細">
    <svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="31"/>${p > 0 ? `<circle class="v" cx="36" cy="36" r="31" pathLength="100" style="--p:${p.toFixed(1)}"/>` : ''}</svg>
    <span><b>${Math.round(w.pct)}%</b><small>${over ? '⚠ ' : ''}水位</small></span></button>`;
}
const RANGES = [['all', '全部'], ['y', '今年'], ['6m', '近 6 個月'], ['3m', '近 3 個月']];
function viewOverview() {
  const rows = S.calc.rows, now = today();
  const all = sumSells(rows);
  const yr = sumSells(rows.filter(r => r.date.startsWith(now.slice(0, 4))));
  const mo = sumSells(rows.filter(r => r.date.startsWith(now.slice(0, 7))));
  const feeOf = list => list.reduce((a, r) => a + r.fee + r.tax, 0);
  const warns = rows.filter(r => r.warn).length;
  const cc = cumChart();
  if (!rows.length) {
    return `<div class="hero"><div class="k">歡迎使用股票帳</div><div class="big" style="font-size:22px;margin:6px 0 10px">還沒有任何交易</div>
      <div class="chips"><span class="tag">按「＋ 新增交易」記第一筆</span><span class="tag">或到「設定」匯入舊資料</span></div></div>
      <div class="card"><button type="button" class="btn primary" data-panel="import">匯入舊版試算表 / Excel</button></div>`;
  }
  return `
    ${warns ? `<button type="button" class="banner" data-act="warns"><span><b>${warns} 筆賣出還沒算出損益</b><small>找不到足夠的買進紀錄（可能是很久以前買的沒記錄），點一下補上</small></span>${ICON.chev}</button>` : ''}
    <div class="hero stat">
      <div class="grow">
        <div class="k">累計已實現損益<button type="button" class="eye" data-act="hide" aria-pressed="${S.hide}" aria-label="隱藏金額" title="${S.hide ? '顯示金額' : '隱藏金額'}">${S.hide ? ICON.eyeOff : ICON.eye}</button></div>
        <div class="big" id="heroNum" data-v="${all.pnl}">${signed(all.pnl)}</div>
      </div>
      ${waterRing()}
      <div class="chips">
        <span class="tag">報酬率 ${counter(all.ret, 'pct')}</span>
        <span class="tag">賣出 ${all.n} 筆・勝率 ${all.n ? Math.round(all.win / all.n * 100) + '%' : '–'}</span>
      </div>
    </div>
    <div class="tiles">
      ${tile(now.slice(0, 4) + ' 年損益', counter(yr.pnl, 'signed'), pnlCls(yr.pnl), '報酬率 ' + pct(yr.ret))}
      ${tile('本月損益', counter(mo.pnl, 'signed'), pnlCls(mo.pnl), '報酬率 ' + pct(mo.ret))}
      ${tile('累計手續費＋證交稅', counter(feeOf(rows), 'int'), '', '今年 ' + int(feeOf(rows.filter(r => r.date.startsWith(now.slice(0, 4))))))}
      ${tile('交易筆數', counter(rows.length, 'n'), '', Object.values(S.calc.pos).filter(p => p.shares > 0).length + ' 檔持有中')}
    </div>
    ${waterCard()}
    <div class="card">
      <div class="cardhead"><h2>累計損益曲線</h2>${help('cum')}</div>
      ${note('cum', '線是累計已實現損益，兩次賣出之間不會變動；圓點是有賣出的日子（紅＝當天賺、綠＝當天賠）。手指在圖上左右滑，或把滑鼠移上去，上方的數字會跟著變成那天的累計。')}
      <div class="readout"><b id="cumNum" class="${pnlCls(cc.total)}">${cc.total == null ? '–' : signed(cc.total)}</b><span id="cumLab">${cumLabel()}</span></div>
      <div class="seg" role="group" aria-label="區間"><span class="ink" aria-hidden="true"></span>${RANGES.map(([k, l]) => `<button type="button" data-range="${k}" aria-pressed="${k === S.cum.range}">${l}</button>`).join('')}</div>
      <div class="chart-wrap" id="cumWrap">${cc.html}<div class="tip" id="cumTip"></div></div>
    </div>
    <div class="card">
      <h2>各股票已實現損益<small>點一下看明細</small></h2>
      ${stockBars()}
    </div>`;
}

let cumPts = [];
const cumLabel = () => ({ all: '全部', y: '今年', '6m': '近 6 個月', '3m': '近 3 個月' }[S.cum.range] + '累計');
function cumChart() {
  const nowStr = today(), r = S.cum.range;
  let from = null;
  if (r === 'y') from = nowStr.slice(0, 4) + '-01-01';
  else if (r === '6m' || r === '3m') from = dayStr(dayNum(nowStr) - (r === '6m' ? 183 : 91));
  const sells = S.calc.rows.filter(x => isSell(x.type) && x.pnl != null && (!from || x.date >= from));
  cumPts = [];
  if (!sells.length) return { html: `<div class="empty">${from ? '這個區間' : ''}還沒有已計算損益的賣出。</div>`, total: null };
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
  return { html, total: acc };
}
let cumRest = () => {};      // 讓曲線回到沒有指著任何一天的樣子
function bindCum() {
  cumRest = () => {};
  const wrap = $('#cumWrap'); if (!wrap || !cumPts.length) return;
  const svg = wrap.querySelector('svg'), tip = $('#cumTip'), cross = $('#cross'), ring = $('#ring'), hit = $('#cumHit');
  let cur = -1;
  const read = (v, label) => {
    const num = $('#cumNum');
    num.className = pnlCls(v); rollTo(num, signed(v)); $('#cumLab').textContent = label;
  };
  cumRest = () => {
    if (cur < 0) return;
    cur = -1;
    tip.style.display = cross.style.display = ring.style.display = 'none';
    read(cumPts[cumPts.length - 1].cum, cumLabel());
  };
  const move = e => {
    const r = svg.getBoundingClientRect(), vx = (e.clientX - r.left) / r.width * cumPts.W;
    let best = 0, bd = Infinity;
    cumPts.forEach((q, i) => { const dd = Math.abs(q.x - vx); if (dd < bd) { bd = dd; best = i; } });
    if (best === cur) return;
    cur = best;
    const q = cumPts[best];
    cross.setAttribute('x1', q.x); cross.setAttribute('x2', q.x); cross.style.display = '';
    ring.setAttribute('cx', q.x); ring.setAttribute('cy', q.y); ring.style.display = '';
    read(q.cum, `到 ${slash(q.date)} 的累計`);
    const items = q.items.slice(0, 5).map(x => `<div><span>${esc(x.code)} ${esc(x.name)}</span><span class="${pnlCls(x.pnl)}">${signed(x.pnl)}</span></div>`).join('');
    tip.innerHTML = `<b>${slash(q.date)} 賣出</b>${items}${q.items.length > 5 ? `<div class="muted"><span>…另 ${q.items.length - 5} 筆</span><span></span></div>` : ''}
      ${q.items.length > 1 ? `<div class="sum"><span>當天合計</span><span class="${pnlCls(q.pnl)}">${signed(q.pnl)}</span></div>` : ''}`;
    tip.style.display = 'block';
    const px = q.x / cumPts.W * r.width, gap = 14;       // 提示框放在指著那天的旁邊，不要蓋住線
    const left = px + gap + tip.offsetWidth <= r.width ? px + gap : px - gap - tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(left, r.width - tip.offsetWidth)) + 'px'; tip.style.top = '2px';
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') cumRest(); });     // 手指放開後先留著，點別的地方才收起來
  hit.addEventListener('pointercancel', () => cumRest());                                       // 改成上下捲動頁面
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('#cumHit')) cumRest(); });

function stockStats() {
  const by = {};
  S.calc.rows.forEach(r => {
    const o = by[r.code] || (by[r.code] = { code: r.code, name: '', sells: 0, win: 0, pnl: 0, basis: 0, unk: 0, fee: 0, rows: [] });
    if (r.name) o.name = r.name;
    o.fee += r.fee + r.tax; o.rows.push(r);
    if (isSell(r.type)) { o.sells++; o.pnl += r.pnl || 0; if (r.pnl > 0) o.win++; if (r.basis > 0) o.basis += r.basis; if (r.warn) o.unk++; }
  });
  const list = Object.values(by).filter(o => o.sells > 0).sort((a, b) => b.pnl - a.pnl);
  const maxPos = Math.max(0, ...list.map(o => o.pnl)), maxNeg = Math.max(0, ...list.map(o => -o.pnl)), tot = (maxPos + maxNeg) || 1;
  return { by, list, tot, zero: maxNeg / tot * 100 };
}
// 一列股票的內容：清單和明細卡的開頭用同一份，放大時才接得起來
function stockRowHtml(o, { zero, tot }, i = 0) {
  const w = Math.abs(o.pnl) / tot * 100, pos = o.pnl >= 0, none = o.unk === o.sells;
  return `<span class="sl">${esc(o.code)} ${esc(o.name)}<small>${o.sells} 筆賣出</small></span>
      <span class="st"><span class="zero" style="left:${zero}%"></span><span class="b${pos ? '' : ' neg'}" style="left:${pos ? zero : zero - w}%;width:${Math.max(w, 0.8)}%;background:${pos ? 'var(--up-bar)' : 'var(--down-bar)'};border-radius:${pos ? '0 4px 4px 0' : '4px 0 0 4px'};animation-delay:${Math.min(i * 0.04, 0.6)}s"></span></span>
      <span class="sv ${none ? '' : pnlCls(o.pnl)}" ${o.unk ? 'title="有賣出還沒算出損益，點開補上"' : ''}>${none ? '⚠ 未計算' : signed(o.pnl) + (o.unk ? ' ⚠' : '') + `<small>${pct(retOf(o.pnl, o.basis))}</small>`}</span>`;
}
function stockBars() {
  const st = stockStats();
  if (!st.list.length) return `<div class="empty">還沒有賣出紀錄。按「＋ 新增交易」開始記，或到「設定」匯入 Excel。</div>`;
  return st.list.map((o, i) => `<button type="button" class="sbar" data-stock="${esc(o.code)}" aria-haspopup="dialog">${stockRowHtml(o, st, i)}</button>`).join('');
}
function paintStock() {
  const st = stockStats(), o = st.by[S.sel];
  if (!o) { if (layer === $('#stock')) closeLayer(); return; }        // 這檔的交易都刪光了
  const ps = (S.calc.pos[o.code] || { periods: [] }).periods, last = ps[ps.length - 1];
  const held = !last ? ['持有', '–'] : last.end ? ['上次抱了', fmtDur(daysBetween(last.start, last.end))] : ['持有中', fmtDur(daysBetween(last.start, today()))];
  const cell = (k, v) => `<div><small>${k}</small><b>${v}</b></div>`;
  const html = `<div class="shead"><div class="stop"><span id="stockTitle">個股明細</span><button type="button" class="iconbtn" data-act="closePanel" aria-label="關閉">${ICON.close}</button></div>
      <div class="sbar">${stockRowHtml(o, st)}</div></div>
    <div class="sfacts">${cell('勝率', o.sells ? `${Math.round(o.win / o.sells * 100)}%` : '–')}${cell('手續費＋稅', int(o.fee))}${cell(held[0], esc(held[1]))}</div>
    <div class="section-title"><span>交易紀錄</span><span>${o.rows.length} 筆・點一下可編輯</span></div>
    <div class="items">${o.rows.slice().reverse().map(r => itemHtml(r, true)).join('')}</div>`;
  const box = $('#stockBody');
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
// 點一檔股票：那一列放大成明細卡，關閉時縮回原來的位置（參考 Motion Primitives 的 Morphing Dialog）
const rowOf = code => main.querySelector(`.sbar[data-stock="${CSS.escape(code || '')}"]`);
let stockAnim = [];
const stopStock = () => { stockAnim.forEach(a => a.cancel()); stockAnim = []; $('#stock').classList.remove('morph'); };
function openStock(code) {
  const row = rowOf(code), prev = rowOf(S.sel);
  stopStock();                                                    // 上一檔還在縮回去就點了另一檔
  if (prev) prev.classList.remove('lifted');
  S.sel = code; paintStock();
  openLayer($('#stock'));
  if (!reduced()) morphStock(true);
  if (row) row.classList.add('lifted');
}
// 只動 transform 和 opacity，手機才不用每一格重畫：外層裁上緣、內層裁下緣，三層一起移動，看起來就是從那一列展開
function morphStock(open) {
  const ov = $('#stock'), card = $('#stockBody'), cut = card.parentElement, top = cut.parentElement, row = rowOf(S.sel);
  const fade = (ms, delay) => top.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, delay, easing: 'linear', fill: 'forwards' });
  if (!open && row) row.classList.remove('lifted');               // 原來那一列先放回去，卡片淡出時才接得起來
  if (!open && stockAnim.length && stockAnim[0].playState === 'running') {      // 還在放大就關掉：從現在的位置倒著播
    const left = stockAnim[0].currentTime;
    stockAnim.forEach(a => a.reverse());
    stockAnim.push(fade(left * 0.4, left * 0.6));
    return stockAnim[0].finished;
  }
  const c = card.getBoundingClientRect(), h = card.querySelector('.sbar').getBoundingClientRect(), r = row && row.getBoundingClientRect();
  const ms = open ? 420 : 300;
  const move = (el, from, to = { transform: 'none' }) => el.animate(open ? [from, to] : [to, from], { duration: ms, easing: 'cubic-bezier(.32,.72,0,1)', fill: open ? 'backwards' : 'forwards' });
  if (r && r.bottom > 0 && r.top < innerHeight) {
    const up = h.top - c.top, down = c.bottom - h.bottom, y = v => ({ transform: `translateY(${v}px)` });
    stockAnim = [move(top, { transform: `translate(${r.left + r.width / 2 - h.left - h.width / 2}px, ${r.top - c.top}px)` }), move(cut, y(-up - down)), move(card, y(down))];
    if (!open) stockAnim.push(fade(ms * 0.4, ms * 0.6));
  } else stockAnim = [move(top, { transform: 'translateY(24px)', opacity: 0 }, { transform: 'none', opacity: 1 })];
  ov.classList.add('morph');
  const first = stockAnim[0];
  if (open) first.finished.then(() => { if (stockAnim[0] === first && !ov.classList.contains('closing')) ov.classList.remove('morph'); }, () => {});
  return first.finished;
}
function stockClosed() {
  stopStock();
  const row = rowOf(S.sel); if (row) row.classList.remove('lifted');
  S.sel = null;
}

/* ---------- 交易明細 ---------- */
const TYPE_ICO = { 普通買進: ['買', 'buy'], 定期定額買進: ['定', 'dca'], 普通賣出: ['賣', 'sell'] };
const TYPE_CHIPS = [['', '全部'], ['普通買進', '買進'], ['定期定額買進', '定期定額'], ['普通賣出', '賣出']];
const slash = d => d.replace(/-/g, '/');
const shortDay = d => (d.slice(0, 4) === today().slice(0, 4) ? '' : d.slice(0, 4) + '/') + Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
const weekday = d => '日一二三四五六'[new Date(dayNum(d) * 864e5).getUTCDay()];
function months() { return [...new Set(S.calc.rows.map(r => r.date.slice(0, 7)))].sort(); }
// 一筆交易（手機清單用；整列都可以點）
function itemHtml(r, withDate) {
  const [ch, cls] = TYPE_ICO[r.type] || ['?', ''];
  return `<button type="button" class="item" data-edit="${esc(r.id)}" data-row="${esc(r.id)}">
    <span class="tico ${cls}" title="${esc(r.type)}">${ch}</span>
    <span class="mid"><span class="title">${withDate ? slash(r.date) : `${esc(r.code)} ${esc(r.name)}`}</span>
      <span class="sub"><span>${num2(r.price)} × ${int(r.qty)} 股</span><span>費 ${int(r.fee + r.tax)}</span>${r.note ? `<span>${esc(r.note)}</span>` : ''}</span></span>
    <span class="right"><span class="a ${pnlCls(r.pnl)}">${r.warn ? '<span class="pw">⚠ 補損益</span>' : r.pnl != null ? signed(r.pnl) + (r.manual ? ' <span class="muted">✎</span>' : '') : num2(r.cash)}</span>
      <span class="t">${r.ret != null ? pct(r.ret) : isSell(r.type) ? '' : '現金流'}</span></span></button>`;
}
function recRows() {
  const { month, type } = S.f, q = S.f.q.trim().toLowerCase();
  return S.calc.rows.filter(r => (!month || r.date.startsWith(month))
    && (type === 'warn' ? r.warn : !type || r.type === type)
    && (!q || [r.code, r.name, r.note].some(v => String(v || '').toLowerCase().includes(q)))).reverse();   // 新的在上面
}
// 搜尋時自動改看全部月份，清掉關鍵字再回到原本的月份
function setSearch(q) {
  const f = S.f, was = f.q.trim(), now = q.trim();
  f.q = q;
  if (now && !was) { f.keepMonth = f.month; f.month = ''; }
  if (!now && was) { if (f.keepMonth != null) f.month = f.keepMonth; f.keepMonth = null; }
}
function endSearch() { if (S.f.q) setSearch(''); }
function recChips() {
  const warns = S.calc.rows.filter(r => r.warn).length;
  if (S.f.type === 'warn' && !warns) S.f.type = '';
  const opt = (v, label) => `<option value="${esc(v)}"${v === S.f.month ? ' selected' : ''}>${esc(label)}</option>`;
  const ms = months(); if (S.f.month && !ms.includes(S.f.month)) S.f.month = '';
  return `<label class="chip sel">${ICON.cal}<select data-f="month" aria-label="月份">${opt('', '全部月份')}${ms.reverse().map(m => opt(m, m.slice(0, 4) + ' 年 ' + Number(m.slice(5)) + ' 月')).join('')}</select>${ICON.down}</label>
    ${warns ? `<button type="button" class="chip warn" data-type="warn" aria-pressed="${S.f.type === 'warn'}">⚠ 待補損益 ${warns}</button>` : ''}
    ${TYPE_CHIPS.map(([k, l]) => `<button type="button" class="chip" data-type="${k}" aria-pressed="${k === S.f.type}">${l}</button>`).join('')}`;
}
function recList() {
  const rows = recRows(), sp = sumSells(rows);
  if (!rows.length) return `<div class="card"><div class="empty">${S.f.q ? `找不到「${esc(S.f.q.trim())}」的交易。` : '這個條件下沒有交易。'}</div></div>`;
  const sum = k => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const pnlCell = r => r.warn ? `<button class="btn sm warn" data-edit="${esc(r.id)}" title="找不到足夠的買進紀錄，點一下手動輸入損益">⚠ 補損益</button>`
    : (r.pnl == null ? '' : `${int(r.pnl)}${r.manual ? ' <span class="muted" title="手動輸入的損益">✎</span>' : ''}${r.ret != null ? `<span class="ret">${pct(r.ret)}</span>` : ''}`);
  const days = new Map();
  rows.forEach(r => { if (!days.has(r.date)) days.set(r.date, []); days.get(r.date).push(r); });
  const cards = [...days].map(([d, list]) => {
    const buy = list.reduce((a, r) => a + (isSell(r.type) ? 0 : -r.cash), 0), s = sumSells(list);
    const total = [buy ? `買進 ${int(buy)}` : '', s.n ? `損益 <b class="${pnlCls(s.pnl)}">${signed(s.pnl)}</b>` : ''].filter(Boolean).join('・');
    return `<div class="day"><div class="day-head"><span><b>${shortDay(d)}</b>（${weekday(d)}）</span><span>${total}</span></div>
      <div class="items">${list.map(r => itemHtml(r)).join('')}</div></div>`;
  }).join('');
  return `<div class="tiles">
      ${tile('已實現損益', signed(sp.pnl), pnlCls(sp.pnl), '報酬率 ' + pct(sp.ret))}
      ${tile('手續費＋證交稅', int(sum('fee') + sum('tax')), '', `共 ${rows.length} 筆交易`)}
    </div>
    <div class="card scroll only-wide" style="padding:4px 8px"><table>
      <thead><tr><th>股票</th><th>交易類型</th><th>交易日期</th><th class="num">價格</th><th class="num">數量</th><th class="num">手續費</th><th class="num">證交稅</th><th class="num">總投入現金流</th><th class="num">損益／報酬率</th><th></th></tr></thead>
      <tbody>${rows.map(r => `<tr data-row="${esc(r.id)}">
        <td>${esc(r.code)} ${esc(r.name)}</td>
        <td><span class="pill ${(TYPE_ICO[r.type] || [])[1] || ''}">${esc(r.type)}</span></td>
        <td>${esc(slash(r.date))}</td>
        <td class="num">${num2(r.price)}</td>
        <td class="num">${int(r.qty)}</td>
        <td class="num">${num2(r.fee)}</td>
        <td class="num">${r.tax ? num2(r.tax) : ''}</td>
        <td class="num">${num2(r.cash)}</td>
        <td class="num ${pnlCls(r.pnl)}">${pnlCell(r)}</td>
        <td class="actions"><button class="btn sm" data-edit="${esc(r.id)}">編輯</button></td></tr>`).join('')}</tbody>
      <tfoot><tr><td colspan="5">合計</td><td class="num">${int(sum('fee'))}</td><td class="num">${int(sum('tax'))}</td><td class="num">${num2(sum('cash'))}</td><td class="num ${pnlCls(sum('pnl'))}">${int(sum('pnl'))}</td><td></td></tr></tfoot>
    </table></div>
    <div class="only-phone">${cards}</div>`;
}
let recHtml = ['', ''];
function viewRecords() {
  if (S.f.month === null) { const ms = months(); S.f.month = ms.length ? ms[ms.length - 1] : ''; }
  recHtml = [recChips(), recList()];
  return `<label class="search">${ICON.search}<input type="search" id="q" placeholder="搜尋代碼、名稱、備註" aria-label="搜尋交易" autocomplete="off" enterkeyhint="search" value="${esc(S.f.q)}"></label>
    <div class="chiprow" id="recChips">${recHtml[0]}</div>
    <div id="recList">${recHtml[1]}</div>`;
}
function paintRecords() {
  const next = [recChips(), recList()];
  ['#recChips', '#recList'].forEach((sel, i) => { if (next[i] !== recHtml[i]) $(sel).innerHTML = next[i]; });
  recHtml = next;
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
  tot.ret = retOf(tot.pnl, tot.basis);
  const mname = METRICS.find(x => x[0] === S.rep.metric)[1];
  const yopts = years.slice().reverse().map(y => `<option value="${y}"${y === S.rep.year ? ' selected' : ''}>${y} 年</option>`).join('');
  const inner = (ico, m) => `<span class="tico mon">${ico}</span>
    <span class="mid"><span class="title">${m.n} 筆交易</span><span class="sub">${[['買', m.buy], ['賣', m.sell], ['費', m.cost]].filter(x => x[1]).map(([k, v]) => `<span>${k} ${int(v)}</span>`).join('')}</span></span>
    <span class="right"><span class="a ${pnlCls(m.pnl)}">${m.sell ? signed(m.pnl) : '–'}</span><span class="t">${m.ret == null ? '' : pct(m.ret)}</span></span>`;
  return `
    <div class="tiles">
      ${tile(S.rep.year + ' 年損益', counter(tot.pnl, 'signed'), pnlCls(tot.pnl))}
      ${tile('全年報酬率', counter(tot.ret, 'pct'), pnlCls(tot.pnl))}
      ${tile('買進投入', counter(tot.buy, 'int'))}
      ${tile('手續費＋證交稅', counter(tot.cost, 'int'))}
    </div>
    <div class="card">
      <div class="filters rephead">
        <div class="cardhead"><h2 id="repTitle">各月${esc(mname)}</h2>${help('rep')}</div>
        <label class="chip sel">${ICON.cal}<select data-rep="year" aria-label="年度">${yopts}</select>${ICON.down}</label>
        <div class="seg" role="group" aria-label="指標"><span class="ink" aria-hidden="true"></span>${METRICS.map(([k, l, sh]) => `<button type="button" data-metric="${k}" aria-pressed="${k === S.rep.metric}" aria-label="${l}"><span class="lg">${l}</span><span class="sh" aria-hidden="true">${sh}</span></button>`).join('')}</div>
      </div>
      ${note('rep', '損益和報酬率：紅色＝獲利、綠色＝虧損（台股慣例），虧損的柱子往基準線下方長。損益算在賣出當月；報酬率＝損益 ÷ 賣出部位的買進成本。點柱子可以看那個月的所有數字。')}
      <div class="chart-wrap" id="chartWrap">${barChart(st)}<div class="tip" id="tip"></div></div>
    </div>
    <div class="only-phone">
      <div class="section-title"><span>${S.rep.year} 年各月明細</span><span>點月份看交易</span></div>
      <div class="items">
        ${st.map((m, i) => m.n ? `<button type="button" class="item" data-month="${S.rep.year}-${pad2(i + 1)}">${inner(`${i + 1}<small>月</small>`, m)}</button>` : '').join('')}
        <div class="item total">${inner('全年', tot)}</div>
      </div>
    </div>
    <div class="card scroll only-wide">
      <h2>${S.rep.year} 年明細表</h2>
      <table>
        <thead><tr><th>月份</th><th class="num">筆數</th><th class="num">買進投入</th><th class="num">賣出回收</th><th class="num">手續費</th><th class="num">證交稅</th><th class="num">已實現損益</th><th class="num">報酬率</th></tr></thead>
        <tbody>${st.map((m, i) => m.n ? `<tr><td>${i + 1} 月</td><td class="num">${m.n}</td><td class="num">${int(m.buy)}</td><td class="num">${int(m.sell)}</td><td class="num">${int(m.fee)}</td><td class="num">${int(m.tax)}</td><td class="num ${pnlCls(m.pnl)}">${int(m.pnl)}</td><td class="num ${pnlCls(m.pnl)}">${m.ret == null ? '' : pct(m.ret)}</td></tr>` : '').join('')}</tbody>
        <tfoot><tr><td>全年</td><td class="num">${tot.n}</td><td class="num">${int(tot.buy)}</td><td class="num">${int(tot.sell)}</td><td class="num">${int(tot.fee)}</td><td class="num">${int(tot.tax)}</td><td class="num ${pnlCls(tot.pnl)}">${int(tot.pnl)}</td><td class="num ${pnlCls(tot.pnl)}">${pct(tot.ret)}</td></tr></tfoot>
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
// 時間軸。窄畫面（手機）：股名在上、橫條在下，一檔一列，剛好一個螢幕寬；寬畫面：股名在左
function holdChart(groups) {
  const nowStr = today(), all = groups.flatMap(g => g.periods), narrow = chartW() < 600;
  const W = narrow ? chartW() : 720, L = narrow ? 1 : 132, R = narrow ? 1 : 18, T = 28, RH = narrow ? 48 : 36;
  const d0 = Math.min(...all.map(c => dayNum(c.start))) - 2, d1raw = Math.max(dayNum(nowStr), ...all.map(c => dayNum(c.end || c.start)));
  const d1 = d1raw <= d0 ? d0 + 1 : d1raw;
  const H = T + groups.length * RH + 8;
  const X = n => L + (n - d0) / (d1 - d0) * (W - L - R);
  let g = '';
  xTicks(d0, d1, narrow ? 4 : 8).forEach(t => {
    const x = X(t.n), side = x < 22 ? 'start' : x > W - 22 ? 'end' : 'middle';
    g += `<line x1="${x}" x2="${x}" y1="${T - 6}" y2="${H - 8}" stroke="var(--line)"/><text x="${x}" y="${T - 12}" text-anchor="${side}" font-size="11" fill="var(--text-3)">${t.label}</text>`;
  });
  holdItems = [];
  groups.forEach((gr, i) => {
    const y = T + i * RH, cy = narrow ? y + 33 : y + RH / 2, bh = narrow ? 14 : 18;
    const nm = !narrow && gr.name.length > 5 ? gr.name.slice(0, 5) + '…' : gr.name;
    g += `<line x1="0" x2="${W}" y1="${y + RH}" y2="${y + RH}" stroke="var(--line)" stroke-opacity=".6"/>`;
    if (narrow) {
      const last = gr.periods[gr.periods.length - 1], n = gr.periods.length;
      g += `<text x="0" y="${y + 18}" font-size="13" font-weight="600" fill="var(--text)">${esc(gr.code)} ${esc(nm)}</text>
        <text x="${W}" y="${y + 18}" text-anchor="end" font-size="12" fill="var(--text-2)">${n > 1 ? n + ' 段・' + (last.open ? '這段 ' : '最近 ') : ''}${fmtDur(last.days)}${last.open ? '・持有中' : ''}</text>`;
    } else g += `<text x="${L - 10}" y="${cy + 4}" text-anchor="end" font-size="12.5" fill="var(--text)">${esc(gr.code)} ${esc(nm)}</text>`;
    gr.periods.forEach(c => {
      const k = holdItems.push(c) - 1;
      const x1 = X(dayNum(c.start)), x2 = X(dayNum(c.end || nowStr)), w = Math.max(x2 - x1, 5), x0 = Math.min(x1, W - R - w);
      const lab = fmtDur(c.days) + (c.open ? ' · 持有中' : '');
      g += `<rect class="hseg" style="animation-delay:${Math.min(i * 0.04, 0.6).toFixed(2)}s;cursor:pointer" data-k="${k}" x="${x0}" y="${cy - bh / 2}" width="${w}" height="${bh}" rx="5" fill="${periodColor(c)}" tabindex="0" role="img" aria-label="${esc(gr.code)} 持有 ${esc(lab)}"/>`;
      if (narrow) return;
      if (w >= 92) g += `<text x="${x1 + 8}" y="${cy + 4}" font-size="11.5" fill="var(--on-bar)" font-weight="600" pointer-events="none">${lab}</text>`;
      else if (w >= 46) g += `<text x="${x1 + 6}" y="${cy + 4}" font-size="11" fill="var(--on-bar)" font-weight="600" pointer-events="none">${fmtDur(c.days)}</text>`;
      else if (x2 + 56 < W) g += `<text x="${x2 + 6}" y="${cy + 4}" font-size="11" fill="var(--text-2)" pointer-events="none">${fmtDur(c.days)}</text>`;
      else g += `<text x="${x1 - 6}" y="${cy + 4}" text-anchor="end" font-size="11" fill="var(--text-2)" pointer-events="none">${fmtDur(c.days)}</text>`;
    });
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="持有時間軸">${g}</svg>`;
}
function viewHold() {
  const groups = holdData();
  if (!groups.length) return `<div class="card"><div class="empty">還沒有交易紀錄。</div></div>`;
  const all = groups.flatMap(g => g.periods);
  const closed = all.filter(c => !c.open && !c.unknown);
  const avg = list => list.length ? Math.round(list.reduce((a, c) => a + c.days, 0) / list.length) : null;
  const win = closed.filter(c => c.pnl > 0), lose = closed.filter(c => c.pnl < 0);
  const openList = all.filter(c => c.open).sort((a, b) => b.days - a.days);
  const avgTile = (k, list) => tile(k, list.length ? fmtDur(avg(list)) : '–', '', list.length ? list.length + ' 段' : '');
  const pnlTxt = c => c.unknown ? '⚠ 未計算' : c.sells ? signed(c.pnl) : '';
  const retTxt = c => c.unknown || !c.sells ? '' : pct(retOf(c.pnl, c.basis));
  const cls = c => c.unknown ? '' : pnlCls(c.pnl);
  const tbl = all.map(c => `<tr>
      <td>${esc(c.code)} ${esc(c.name)}</td><td>${esc(slash(c.start))}</td><td>${c.open ? '<span class="muted">持有中</span>' : esc(slash(c.end))}</td>
      <td class="num">${esc(fmtDur(c.days))}</td><td class="num">${c.buys} / ${c.sells}</td>
      <td class="num ${cls(c)}">${pnlTxt(c)}</td>
      <td class="num ${cls(c)}">${retTxt(c)}</td></tr>`).join('');
  const items = all.map(c => `<div class="item"><span class="hdot" style="background:${periodColor(c)}"></span>
      <span class="mid"><span class="title">${esc(c.code)} ${esc(c.name)}</span>
        <span class="sub"><span>${slash(c.start)} → ${c.open ? '持有中' : slash(c.end)}</span><span>${esc(fmtDur(c.days))}</span><span>買 ${c.buys}・賣 ${c.sells} 次</span></span></span>
      <span class="right"><span class="a ${cls(c)}">${pnlTxt(c) || '–'}</span><span class="t">${retTxt(c)}</span></span></div>`).join('');
  return `
    <div class="tiles">
      ${tile('目前持有中', openList.length + ' 檔', '', openList.length ? `最久：${esc(openList[0].code)} ${esc(fmtDur(openList[0].days))}` : '')}
      ${avgTile('已賣出平均持有', closed)}
      ${avgTile('賺錢的平均持有', win)}
      ${avgTile('賠錢的平均持有', lose)}
    </div>
    <div class="card">
      <div class="cardhead"><h2>每檔股票抱了多久</h2>${help('hold')}</div>
      ${note('hold', '一條橫條＝從買進（庫存從 0 變成有）到賣光為止的一段持有，點一下看詳細。從第一筆「有記錄」的買進開始算，更早沒記錄的買進不會算進去。同一檔賣光後再買，會變成新的一段。')}
      <div class="legend"><span><i style="background:var(--series)"></i>持有中</span><span><i style="background:var(--up-bar)"></i>已賣出・賺</span><span><i style="background:var(--down-bar)"></i>已賣出・賠</span><span><i style="background:var(--text-3)"></i>損益未知</span></div>
      <div class="chart-wrap" id="holdWrap">${holdChart(groups)}<div class="tip" id="holdTip"></div></div>
    </div>
    <div class="only-phone">
      <div class="section-title"><span>持有區段明細</span><span>${all.length} 段</span></div>
      <div class="items">${items}</div>
    </div>
    <div class="card scroll only-wide">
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
const pctNum = x => Number((x * 100).toFixed(3));
function viewSettings() {
  const s = S.settings, u = St.status.user || {}, local = St.status.mode === 'local';
  const row = (panel, title, sub) => `<button type="button" class="row-btn" ${panel}><span class="grow"><b>${title}</b><small>${sub}</small></span>${ICON.chev}</button>`;
  const picks = (attr, map, cur) => Object.keys(map).map(k => `<button type="button" class="chip" ${attr}="${k}" aria-pressed="${k === cur}">${map[k]}</button>`).join('');
  const incl = String(s.waterEtf || '').split(',').filter(Boolean);
  return `
    <div class="group"><div class="section-title"><span>帳號</span></div>
      <div class="list"><div class="row-btn">
        ${u.photoURL ? `<img class="avatar" src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : `<span class="avatar">${esc((u.displayName || u.email || '股')[0])}</span>`}
        <span class="grow"><b>${esc(u.displayName || u.email || '')}</b><small>${local ? '資料只存在這台裝置的瀏覽器，清除瀏覽資料就會不見。設定好 Firebase 之後就能登入同步。' : `${esc(u.displayName ? u.email || '' : '')}${u.displayName && u.email ? '<br>' : ''}資料會自動同步到雲端，沒網路也能記帳`}</small></span>
        ${local ? '' : '<button type="button" class="btn sm" data-act="signout">登出</button>'}
      </div></div></div>
    <div class="group"><div class="section-title"><span>記帳</span></div>
      <div class="list">
        ${row('data-panel="fees"', '手續費、證交稅與成本法', `${Number((s.discount * 10).toFixed(2))} 折・最低 ${raw.num2(s.minFee)} 元・定期定額 ${raw.num2(s.dcaFee)} 元・${s.method === 'fifo' ? '先進先出' : '平均成本'}`)}
        ${row('data-panel="water"', '股票水位', s.capital > 0 ? `操作本金 ${int(s.capital)}${s.warnLevel > 0 ? `・警戒線 ${raw.num2(s.warnLevel)}%` : ''}${incl.length ? '・含 ' + esc(incl.join('、')) : ''}` : '還沒填操作本金，填了才會顯示水位')}
      </div></div>
    <div class="group"><div class="section-title"><span>資料</span></div>
      <div class="list">
        ${row('data-panel="import"', '匯入資料', '舊版試算表、券商對帳單、備份檔')}
        ${row('data-act="backup"', '下載備份', `${S.trades.length} 筆交易和設定存成一個檔案`)}
      </div></div>
    <div class="group"><div class="section-title"><span>外觀</span></div>
      <div class="card looks">
        <div class="field"><span class="lb">顏色</span><div class="chips">${picks('data-theme-pick', THEMES, getTheme())}</div></div>
        <div class="field"><span class="lb">風格</span><div class="chips">${picks('data-style-pick', STYLES, getStyle())}</div></div>
        <div class="note">「經典」是實色卡片，比較省電。這兩個選擇只存在這台裝置。</div>
      </div></div>
    <div class="note" style="text-align:center;margin:20px 0">股票帳 v${VERSION}・${S.trades.length} 筆交易</div>`;
}

const saveFoot = act => `<div class="row-end foot"><button type="button" class="btn" data-act="closePanel">取消</button><button type="button" class="btn primary" data-act="${act}">儲存</button></div>`;
const PANELS = {
  fees: ['手續費、證交稅與成本法', () => {
    const s = S.settings;
    return `<div class="grid2">
        <div class="field"><label for="sDisc">手續費折數（3 = 3 折）</label><input type="number" id="sDisc" step="0.1" min="0" max="10" inputmode="decimal" value="${Number((s.discount * 10).toFixed(2))}"></div>
        <div class="field"><label for="sMin">最低手續費（元）</label><input type="number" id="sMin" step="1" min="0" inputmode="decimal" value="${s.minFee}"></div>
        <div class="field"><label for="sDca">定期定額每筆（元）</label><input type="number" id="sDca" step="1" min="0" inputmode="decimal" value="${s.dcaFee}"></div>
        <div class="field"><label for="sMethod">成本計算方式</label><select id="sMethod"><option value="avg"${s.method === 'avg' ? ' selected' : ''}>平均成本</option><option value="fifo"${s.method === 'fifo' ? ' selected' : ''}>先進先出</option></select></div>
        <div class="field"><label for="sStax">股票證交稅（%）</label><input type="number" id="sStax" step="0.01" min="0" inputmode="decimal" value="${pctNum(s.stockTax)}"></div>
        <div class="field"><label for="sEtax">ETF 證交稅（%）</label><input type="number" id="sEtax" step="0.01" min="0" inputmode="decimal" value="${pctNum(s.etfTax)}"></div>
        <div class="field"><label for="sBtax">債券 ETF 證交稅（%）</label><input type="number" id="sBtax" step="0.01" min="0" inputmode="decimal" value="${pctNum(s.bondTax)}"></div>
      </div>
      <div class="hint">修改只影響之後新增的交易，已記錄的手續費不會變；「成本計算方式」會立刻重算所有損益。</div>
      <details class="more"><summary>計算規則</summary><div class="hint">手續費＝成交金額 × 0.1425% × 折數，無條件捨去，不足最低收費者以最低計。代碼 00 開頭視為 ETF；00 開頭且結尾是 B（例如 00679B）視為債券 ETF，目前政府免徵證交稅，若恢復課徵（0.1%）改上面那格即可。</div></details>
      ${saveFoot('saveFees')}`;
  }],
  water: ['股票水位', () => {
    const s = S.settings, wd = waterData();
    return `<div class="grid2">
        <div class="field"><label for="sCap">操作本金（元）</label><input type="number" id="sCap" step="1000" min="0" value="${s.capital || ''}" placeholder="例如 1000000" inputmode="numeric"></div>
        <div class="field"><label for="sWarn">警戒線（%，0＝不顯示）</label><input type="number" id="sWarn" step="1" min="0" max="100" inputmode="numeric" value="${s.warnLevel}"></div>
      </div>
      <div class="hint" style="margin-bottom:12px">目前算出的持股成本（<span id="sysLabel">個股${wd.incl.length ? '＋' + esc(wd.incl.join('、')) : ''}</span>）：<b id="sysCost">${int(wd.holdCost)}</b>。操作本金通常＝這個數字＋準備拿來買股票的現金。</div>
      <label class="check"><input type="checkbox" id="sCapPnl"${s.capitalPnl ? ' checked' : ''}><span>總資金自動加上已實現損益<small>賺的錢留在帳戶裡可以再用</small></span></label>
      <div class="field" style="margin-top:12px"><span class="lb">也算進水位的 ETF（例如正 2 這類風險比較大的）</span>${etfChecks()}</div>
      <details class="more"><summary>水位怎麼算</summary><div class="hint">水位＝持股成本 ÷ 總資金。總資金＝操作本金（＋已實現損益）。<br>操作本金＝你拿來做個股（不含 ETF）的資金，不是銀行餘額，填一次就好。之後只有真的另外存錢進去或領錢出來時，才需要改這個數字。</div></details>
      ${saveFoot('saveWater')}`;
  }],
  import: ['匯入資料', () => `
      <div class="hint" style="margin-bottom:12px">可以選這幾種檔案，系統會自動判斷：<br>
        ・<b>舊版股票帳的 Google 試算表</b>（檔案 → 下載 → Microsoft Excel）：交易、手動損益、設定全部搬過來，重複匯入不會變兩份。<br>
        ・<b>券商對帳 Excel／CSV</b>：每個月份分頁都會讀；需要「股票代碼、交易類型、交易日期、價格、數量」欄位，手續費欄可有可無。<br>
        ・<b>本 App 的備份檔</b>（.json）：同一筆會覆蓋，不會重複。</div>
      <span class="btn primary filebtn">選擇檔案…<input type="file" id="impFile" aria-label="選擇要匯入的檔案" accept=".xlsx,.xls,.csv,.tsv,.txt,.json"></span>
      <details class="more"><summary>或是直接貼上表格</summary>
        <textarea class="csv" id="csvText" aria-label="貼上表格" placeholder="股票代碼,交易類型,交易日期,價格,數量,手續費&#10;0050,定期定額買進,2026/8/3,102,48,1"></textarea>
        <div class="row-end" style="margin-top:8px"><button type="button" class="btn" data-act="previewImport">預覽</button></div>
      </details>
      <div id="importPreview" style="margin-top:12px"></div>`],
};
function openPanel(k) {
  const [title, body] = PANELS[k];
  S.importRows = null;
  $('#panelTitle').textContent = title;
  $('#panelBody').innerHTML = body();
  openLayer($('#panel'));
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
    <tbody>${list.slice(0, 12).map(t => `<tr><td>${esc(t.date)}</td><td>${esc(t.code)} ${esc(t.name)}</td><td>${esc(t.type)}</td><td class="num">${raw.num2(t.price)}</td><td class="num">${raw.int(t.qty)}</td><td class="num">${raw.num2(t.fee)}</td><td class="num">${raw.num2(t.tax)}</td></tr>`).join('')}</tbody></table></div>
    ${list.length > 12 ? `<div class="note">只顯示前 12 筆</div>` : ''}`;
}
function doImport() {
  const p = S.importRows; if (!p) return;
  S.importRows = null;
  if (p.kind === 'legacy' || p.kind === 'backup') {
    const useSet = p.settings && F('impSettings') && F('impSettings').checked;
    St.bulk(p.trades.map(t => ({ type: 'put', c: 'trades', obj: p.kind === 'backup' ? t : { ...t }, keepTime: p.kind === 'backup' && !!t.createdAt })));
    if (useSet) saveSettings(Object.fromEntries(Object.entries(p.settings).filter(([k]) => k in DEF)));
    S.f.month = null; closeLayer();
    toast(`已匯入 ${p.trades.length} 筆${useSet ? '，並套用設定' : ''}`);
    return;
  }
  const list = p.ok;
  let used = 0;
  if (F('useExcelPnl') && F('useExcelPnl').checked) excelPnlPicks(list, S.trades, S.settings.method).forEach(i => { list[i].pnlManual = list[i].excelPnl; used++; });
  addTrades(list);
  S.f.month = null; closeLayer();
  toast('已匯入 ' + list.length + ' 筆' + (used ? `，其中 ${used} 筆沿用 Excel 損益` : ''));
}

/* ---------- 底部面板（新增交易、設定子頁共用） ----------
   打開時在瀏覽紀錄多放一格，手機按返回鍵就只會關掉面板，不會離開 App */
let layer = null, under = null, skipPop = false, openedAt = 0;      // under＝被蓋在下面的那一層（個股明細 → 編輯交易）
const layerTimer = new WeakMap(), layerFrom = new WeakMap();
const opened = () => (layer ? 1 : 0) + (under ? 1 : 0);
const depth = () => Number(history.state && history.state.sheet) || 0;
// 等面板收好、看得到後面的畫面了再執行
const waiting = [];
function afterSheet(fn) {
  if (!document.documentElement.classList.contains('sheeting')) setTimeout(fn, 60);
  else if (!waiting.includes(fn)) waiting.push(fn);
}
const clearDrag = ov => { const s = ov.querySelector('.modal'); ov.classList.remove('dragging'); s.style.transform = ''; ov.querySelector('.scrim').style.opacity = ''; };
function openLayer(ov) {
  clearTimeout(layerTimer.get(ov));
  layerFrom.set(ov, document.activeElement && document.activeElement.matches(':focus-visible') ? document.activeElement : null);   // 只有用鍵盤時才把焦點還回去
  clearDrag(ov); ov.classList.remove('closing'); ov.hidden = false;
  ov.querySelector('.modal').scrollTop = 0;
  if (layer && layer !== ov) under = layer;
  layer = ov; openedAt = performance.now();
  document.documentElement.classList.add('sheeting');
  document.documentElement.style.overflow = 'hidden';
  if (document.activeElement && !ov.contains(document.activeElement)) document.activeElement.blur();
  if (depth() < opened()) history.pushState({ sheet: opened() }, '');
}
function hideLayer() {
  const ov = layer; if (!ov) return;
  layer = under; under = null;
  $('#sugg').hidden = true; S.editing = null;
  if (!layer) document.documentElement.style.overflow = '';
  if (document.activeElement && ov.contains(document.activeElement)) document.activeElement.blur();
  const from = layerFrom.get(ov), stock = ov.id === 'stock';
  if (from && from.isConnected) from.focus({ preventScroll: true });
  const done = () => {
    ov.hidden = true; ov.classList.remove('closing'); clearDrag(ov);
    if (stock) stockClosed();
    if (layer) return;
    document.documentElement.classList.remove('sheeting');
    setTimeout(() => waiting.splice(0).forEach(fn => fn()), 60);
  };
  if (reduced()) return done();
  ov.classList.remove('dragging'); ov.classList.add('closing');
  if (stock) morphStock(false).then(() => { if (layer !== ov && under !== ov) done(); }, () => {});
  else layerTimer.set(ov, setTimeout(done, 230));
}
function closeLayer() {
  if (!layer) return;
  hideLayer();
  if (depth() > opened()) { skipPop = true; history.back(); }
}
addEventListener('popstate', () => {
  if (skipPop) { skipPop = false; if (depth() < opened()) history.pushState({ sheet: opened() }, ''); return; }   // 剛關掉又馬上打開另一個面板
  while (opened() > depth()) hideLayer();
});
// 按住把手或標題往下拖就能關閉；拖不夠遠會彈回去（只有手機的底部面板）
function enableDrag(ov) {
  const sheet = ov.querySelector('.modal'), scrim = ov.querySelector('.scrim');
  let d = null;
  sheet.addEventListener('pointerdown', e => {
    if (layer !== ov || e.button || !matchMedia('(max-width: 640px)').matches) return;
    if (!e.target.closest('.grab, h2') || e.target.closest('button')) return;
    d = { y: e.clientY, dy: 0, lastY: e.clientY, lastT: e.timeStamp, v: 0, h: sheet.offsetHeight };
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', e => {
    if (!d) return;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.v = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY; d.lastT = e.timeStamp; d.dy = Math.max(0, e.clientY - d.y);
    ov.classList.add('dragging');
    sheet.style.transform = `translateY(${d.dy}px)`;
    scrim.style.opacity = 1 - Math.min(1, d.dy / d.h) * 0.9;
  });
  const end = e => {
    if (!d) return;
    const { dy, v, h } = d, idle = e.timeStamp - d.lastT > 80;    // 停住再放開不算甩動
    d = null;
    if (e.type === 'pointerup' && (dy > h * 0.35 || (dy > 24 && v > 0.5 && !idle))) closeLayer();
    else clearDrag(ov);
  };
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
}
['#overlay', '#panel', '#stock'].forEach(sel => {
  const ov = $(sel); let down = null;
  if (sel !== '#stock') enableDrag(ov);
  // 面板還在滑上來時的點擊不算：多半是在清單上連點兩下，別當成「點外面＝關閉」或誤按欄位
  ['mousedown', 'click'].forEach(t => ov.addEventListener(t, e => {
    if (e.isTrusted && e.detail && performance.now() - openedAt < 350) { e.preventDefault(); e.stopPropagation(); }
  }, true));
  ov.addEventListener('pointerdown', e => { down = e.target; });
  ov.addEventListener('click', e => { if (e.target === ov && down === ov && layer === ov) closeLayer(); });    // 點面板外面＝關閉
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && layer) closeLayer(); });
// 面板打開時，Tab 鍵不會跑到後面的頁面（不用 inert：清單長的時候整頁樣式要重算，開關面板會頓一下）
document.addEventListener('focusin', e => {
  if (layer && !layer.contains(e.target) && !e.target.closest('#toast')) layer.querySelector('.modal').focus({ preventScroll: true });
});

/* ---------- 新增／編輯表單 ---------- */
const curType = () => document.querySelector('input[name=type]:checked').value;
function openForm(id) {
  const t = id ? S.trades.find(x => x.id === id) : null;
  const warn = !!t && S.calc.rows.some(r => r.id === id && r.warn);
  S.feeTouched = false; S.autoName = ''; $('#sugg').hidden = true;
  $('#formTitle').textContent = t ? '編輯交易' : '新增交易';
  $('#delBtn').hidden = !t;
  $('#saveNextBtn').hidden = !!t;
  document.querySelector(`input[name=type][value="${t ? t.type : '普通買進'}"]`).checked = true;
  F('fDate').value = t ? t.date : (S.lastDate || today());
  F('fCode').value = t ? t.code : '';
  const known = t ? nameFor(t.code) : '';
  F('fName').value = t ? t.name || known : '';
  if (F('fName').value === known) S.autoName = known;      // 名稱不是自己改過的，換代碼時就跟著換
  F('fPrice').value = t ? t.price : ''; F('fQty').value = t ? t.qty : '';
  F('fFee').value = t ? t.fee : ''; F('fTax').value = t ? t.tax : ''; F('fNote').value = t ? t.note : '';
  F('fPnl').value = t && t.pnlManual != null ? t.pnlManual : ''; F('fCostPx').value = '';
  F('pnlBox').open = !!t && t.pnlManual != null;            // 平常收合；有手動損益、或系統算不出來時才展開
  openLayer($('#overlay'));
  S.editing = t || null;
  updatePreview(!t);
  const target = warn ? 'fPnl' : matchMedia('(min-width: 641px)').matches ? (t ? 'fPrice' : 'fCode') : '';   // 手機上不自動跳出鍵盤，除非是來補損益的
  if (target) setTimeout(() => { if (layer !== $('#overlay')) return; F(target).focus({ preventScroll: true }); if (warn) F(target).scrollIntoView({ block: 'center' }); }, 60);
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
    lines.push(`成交金額 ${raw.num2(amt)}　→　現金流 <b>${raw.num2(cash)}</b>`);
  }
  const p = S.calc.pos[code];
  if (code) lines.push(p && p.shares > 0 ? `目前庫存 ${int(p.shares)} 股，平均成本 ${num2(p.cost / p.shares)}` : '目前沒有這檔的庫存');
  if (code && isBondEtf(code) && isSell(type)) lines.push('<span class="muted">債券 ETF：證交稅依設定（目前免徵）</span>');
  const sell = isSell(type);
  $('#pnlBox').hidden = !sell;
  F('taxField').hidden = !sell;                 // 買進沒有證交稅
  F('fCodeName').textContent = F('fName').value.trim();
  if (sell && price > 0 && qty > 0 && code && F('fDate').value) {
    const est = estimateSell(code, F('fDate').value, price, qty, Number(F('fFee').value) || 0, Number(F('fTax').value) || 0);
    if (!est || est.pnl == null) F('pnlBox').open = true;
    lines.push(!est || est.pnl == null
      ? '找不到足夠的買進紀錄，沒辦法預估損益；可以在下面手動填'
      : `預估損益 <b class="${pnlCls(est.pnl)}">${signed(est.pnl)}</b>（${pct(est.ret)}，依${S.settings.method === 'fifo' ? '先進先出' : '平均成本'}自動算）`);
  }
  const pw = priceWarn(code, price, S.editing && S.editing.id);
  if (pw) lines.push(`<span class="pw">${pw}</span>`);
  $('#preview').innerHTML = lines.join('<br>') || '填入價格與數量後會顯示現金流';
}
function saveForm(keepOpen) {
  if (layer !== $('#overlay')) return;          // 關閉途中又按到儲存，不要重複記帳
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
  afterSheet(beam);
  if (navigator.vibrate) navigator.vibrate(12);
  if (keepOpen && !editing) {
    F('fCode').value = ''; F('fName').value = ''; F('fPrice').value = ''; F('fQty').value = '';
    F('fFee').value = ''; F('fTax').value = ''; F('fNote').value = ''; F('fPnl').value = ''; S.feeTouched = false;
    updatePreview(true); F('fCode').focus();
  } else closeLayer();
  scheduleRender();
}

/* ---------- 外觀（深淺色） ---------- */
const THEMES = { auto: '跟隨系統', light: '淺色', dark: '深色' };
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M2.5 12h2M19.5 12h2M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z"/></svg>',
};
const sysDark = matchMedia('(prefers-color-scheme: dark)');
function getTheme() { const t = localStorage.getItem('stockapp:theme'); return t === 'light' || t === 'dark' ? t : 'auto'; }
const isDark = () => { const t = getTheme(); return t === 'dark' || (t === 'auto' && sysDark.matches); };
// 換外觀：先拍下舊畫面，一次換好顏色，再整張淡過去；不支援的瀏覽器直接換
let fading = null;
function restyle(change, animate) {
  const root = document.documentElement;
  if (!animate) return change();
  if (fading) fading.skipTransition();                   // 連點時不排隊
  root.classList.add('theming');
  const end = () => root.classList.remove('theming');
  if (reduced() || !document.startViewTransition) { change(); void root.offsetWidth; return end(); }
  const vt = fading = document.startViewTransition(change);
  vt.ready.catch(() => {});
  vt.finished.finally(() => { if (fading === vt) { fading = null; end(); } });
}
function applyTheme(t, animate) {
  if (t === 'auto') localStorage.removeItem('stockapp:theme'); else localStorage.setItem('stockapp:theme', t);      // 先記住選擇，連點才不會漏掉
  restyle(() => setTheme(t), animate);
}
function setTheme(t) {
  const root = document.documentElement;
  if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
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
function getStyle() { return localStorage.getItem('stockapp:style') === 'classic' ? 'classic' : 'glass'; }
// 手機瀏覽器上方狀態列的顏色
function setBarColor() {
  const g = getStyle() === 'glass', d = isDark();
  F('themeColor').setAttribute('content', g ? (d ? '#0d1020' : '#eef0f6') : (d ? '#121211' : '#f4f4f2'));
}
const applyStyle = (v, animate) => restyle(() => setStyle(v), animate);
function setStyle(v) {
  const root = document.documentElement;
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
$('#cancelBtn').addEventListener('click', closeLayer);
$('#form').addEventListener('submit', e => { e.preventDefault(); saveForm(false); });
$('#saveNextBtn').addEventListener('click', () => saveForm(true));
$('#typeseg').addEventListener('change', () => updatePreview(true));
// 名稱：只在「空的」或「還是上次自動帶入的」時才跟著代碼換，手動打的名稱不會被蓋掉
function syncName() {
  const n = nameFor(F('fCode').value.trim().toUpperCase());
  const cur = F('fName').value;
  if (!cur || cur === S.autoName) { F('fName').value = n; S.autoName = n; }
}
function knownStocks() {
  const names = codeNames(), last = {};
  S.calc.rows.forEach(r => { last[r.code] = r.date; });
  return Object.keys(names).sort((a, b) => last[a] < last[b] ? 1 : last[a] > last[b] ? -1 : 0).map(c => ({ code: c, name: names[c] }));
}
const norm = s => String(s).toUpperCase().replace(/臺/g, '台');
// 建議清單：自己買賣過的排前面，再從對照表找（代碼開頭、名稱開頭、名稱包含）
function findStocks(raw) {
  const q = norm(raw), own = knownStocks();
  if (!q) return own.slice(0, 8);
  const has = x => x.code.startsWith(q) || norm(x.name).includes(q);
  const mine = own.filter(has), seen = new Set(mine.map(x => x.code));
  if (q.length < 2) return mine.slice(0, 8);
  const rank = x => (x.code.startsWith(q) ? 0 : norm(x.name).startsWith(q) ? 1 : 2);
  const rest = Object.entries(NAMES).map(([code, name]) => ({ code, name })).filter(x => !seen.has(x.code) && has(x))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) ? a.name.length - b.name.length : 0) || (a.code < b.code ? -1 : 1));
  return mine.concat(rest).slice(0, 20);
}
function showSugg() {
  const box = $('#sugg'), raw = F('fCode').value.trim();
  const list = nameFor(raw.toUpperCase()) ? [] : findStocks(raw);      // 代碼已經打完整，就不用再列
  if (!list.length) { box.hidden = true; return; }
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
F('fCode').addEventListener('change', () => {
  const q = norm(F('fCode').value.trim());               // 直接打完整股名（例如 台積電）也認得，換成代碼
  const hit = q && !nameFor(q) && [...knownStocks(), ...Object.entries(NAMES).map(([code, name]) => ({ code, name }))].find(x => norm(x.name) === q);
  if (hit) F('fCode').value = hit.code;
  syncName(); updatePreview(true);
});
$('#sugg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) pickStock(b.dataset.code, b.dataset.name); });
F('form').addEventListener('focusin', e => { if (e.target.id !== 'fCode' && !e.target.closest('#sugg')) $('#sugg').hidden = true; });
document.addEventListener('click', e => { if (!e.target.closest('#sugg') && e.target.id !== 'fCode') $('#sugg').hidden = true; });
['fPrice', 'fQty'].forEach(id => F(id).addEventListener('input', () => updatePreview(true)));
F('fName').addEventListener('input', () => { F('fCodeName').textContent = F('fName').value.trim(); });
F('fDate').addEventListener('change', () => updatePreview(false));
F('fCostPx').addEventListener('input', () => {
  const c = parseFloat(F('fCostPx').value), price = parseFloat(F('fPrice').value), qty = parseFloat(F('fQty').value);
  if (c >= 0 && price > 0 && qty > 0) F('fPnl').value = Math.round(price * qty - (Number(F('fFee').value) || 0) - (Number(F('fTax').value) || 0) - c * qty);
});
['fFee', 'fTax'].forEach(id => F(id).addEventListener('input', () => { S.feeTouched = true; updatePreview(false); }));
$('#delBtn').addEventListener('click', () => {
  const t = S.editing; if (!t) return;
  deleteTrade(t.id); closeLayer();
  toast(`已刪除 ${t.code} ${t.type}`, { kind: 'del', action: '復原', onAction: () => { S.flashId = t.id; St.bulk([{ type: 'put', c: 'trades', obj: t, keepTime: true }]); } });
});

const main = $('#main');
async function onClick(e) {
  const pick = a => e.target.closest(`[data-${a}]`);
  let el;
  if (el = pick('theme-pick')) return applyTheme(el.dataset.themePick, true);
  if (el = pick('style-pick')) return applyStyle(el.dataset.stylePick, true);
  if (el = pick('edit')) return openForm(el.dataset.edit);
  if (el = pick('panel')) return openPanel(el.dataset.panel);
  if (el = pick('month')) { S.f.month = el.dataset.month; S.f.type = ''; return go('records'); }        // 月報表 → 那個月的交易
  if (el = pick('type')) { S.f.type = el.dataset.type; if (S.f.type === 'warn') S.f.month = S.f.keepMonth = ''; return paintRecords(); }
  if (el = pick('range')) {
    if (el.dataset.range === S.cum.range) return;
    S.cum.range = el.dataset.range; pressSeg(el); repaint('#cumWrap'); bindCum();
    const last = cumPts[cumPts.length - 1], num = $('#cumNum');
    num.className = last ? pnlCls(last.cum) : ''; rollTo(num, last ? signed(last.cum) : '–'); $('#cumLab').textContent = cumLabel();
    return;
  }
  if (el = pick('metric')) {
    if (el.dataset.metric === S.rep.metric) return;
    S.rep.metric = el.dataset.metric; pressSeg(el); repaint('#repTitle'); repaint('#chartWrap'); bindChart();
    return;
  }
  if (el = pick('stock')) return openStock(el.dataset.stock);
  if (el = pick('fold')) return toggleFold(el.dataset.fold);
  if (el = pick('act')) return act(el.dataset.act);
}
async function act(a) {
  const v = id => parseFloat(F(id).value) || 0, blank = id => F(id).value.trim() === '';
  const save = s => {
    if (Object.values(s).some(x => typeof x === 'number' && x < 0)) return toast('請檢查數字欄位', { err: true });
    saveSettings(s); closeLayer(); toast('設定已儲存');
  };
  if (a === 'closePanel') closeLayer();
  else if (a === 'hide') {
    S.hide = !S.hide; localStorage.setItem('stockapp:hide', S.hide ? '1' : '0');
    render();
  } else if (a === 'toWater') $('#water').scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
  else if (a === 'saveFees') {
    if (layer !== $('#panel')) return;
    if (['sDisc', 'sMin', 'sDca', 'sStax', 'sEtax'].some(blank)) return toast('有欄位還沒填', { err: true });
    save({ discount: v('sDisc') / 10, minFee: v('sMin'), dcaFee: v('sDca'), stockTax: v('sStax') / 100, etfTax: v('sEtax') / 100, bondTax: v('sBtax') / 100, method: F('sMethod').value });
  } else if (a === 'saveWater') {
    if (layer !== $('#panel')) return;
    save({ capital: v('sCap'), warnLevel: v('sWarn'), capitalPnl: F('sCapPnl').checked ? 1 : 0, waterEtf: [...document.querySelectorAll('.etfck:checked')].map(x => x.value).join(',') });
  } else if (a === 'warns') {
    const list = S.calc.rows.filter(r => r.warn);
    if (list.length === 1) return openForm(list[0].id);
    S.f.type = 'warn'; S.f.month = ''; go('records');
  } else if (a === 'previewImport') {
    S.importRows = buildImportText(F('csvText').value, S.trades, S.settings);
    $('#importPreview').innerHTML = importPreviewHtml();
  } else if (a === 'doImport') {
    if (layer === $('#panel')) doImport();
  } else if (a === 'backup') {
    download(`股票帳備份-${today()}.json`, backupJson(S.trades, St.get('settings', 'main') || {}));
    toast('已下載備份');
  } else if (a === 'signout') {
    await St.signOut();
  }
}
main.addEventListener('click', onClick);
$('#panel').addEventListener('click', onClick);
$('#stock').addEventListener('click', onClick);
main.addEventListener('change', e => {
  if (e.target.dataset.f === 'month') { S.f.month = e.target.value; if (S.f.q) S.f.keepMonth = S.f.month; paintRecords(); }
  if (e.target.dataset.rep === 'year') { S.rep.year = e.target.value; S.anim = 'chart'; render(); }
});
// 搜尋：注音還沒選字時先不篩選
const onSearch = e => { if (e.target.id !== 'q' || e.isComposing) return; setSearch(e.target.value); paintRecords(); };
main.addEventListener('input', onSearch);
main.addEventListener('compositionend', onSearch);
main.addEventListener('keydown', e => { if (e.target.id === 'q' && e.key === 'Enter' && !e.isComposing) e.target.blur(); });
$('#panel').addEventListener('change', async e => {
  if (e.target.classList.contains('etfck')) {          // 勾選 ETF 時，即時預覽持股成本（還沒儲存）
    const list = [...document.querySelectorAll('.etfck:checked')].map(x => x.value);
    $('#sysLabel').textContent = '個股' + (list.length ? '＋' + list.join('、') : '');
    $('#sysCost').textContent = int(waterData(list).holdCost);
    return;
  }
  if (e.target.id === 'impFile' && e.target.files[0]) {
    const file = e.target.files[0]; e.target.value = '';
    S.importRows = { loading: true }; $('#importPreview').innerHTML = importPreviewHtml();
    try { S.importRows = await readImportFile(file, S.trades, S.settings); }
    catch (err) { S.importRows = { err: '讀不了這個檔案：' + (err.message || err) }; }
    const box = $('#importPreview'); if (box) { box.innerHTML = importPreviewHtml(); box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  }
});

// 往下滑時把「新增交易」縮成小圓鈕，往回滑或到頂端時展開（只有手機版的浮動按鈕）
let fabY = 0;
addEventListener('scroll', () => {
  const dy = scrollY - fabY;
  if (scrollY >= 40 && Math.abs(dy) < 8) return;         // 手指微微晃動不算
  document.documentElement.classList.toggle('fab-mini', scrollY >= 40 && dy > 0);
  fabY = scrollY;
}, { passive: true });

history.scrollRestoration = 'manual';
let lastW = innerWidth, rzT;
addEventListener('resize', () => {
  moveInk();
  clearTimeout(rzT);
  rzT = setTimeout(() => { if (Math.abs(innerWidth - lastW) > 20) { lastW = innerWidth; if (!layer) render(); } }, 180);   // 轉橫向時重畫圖表
});

/* ---------- 啟動 ---------- */
St.onError(e => { console.error(e); toast('同步發生問題：' + (e.code || e.message || e), { err: true }); });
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
  S.anim = 'page';
  gate.classList.add('hide');
}).catch(e => {
  $('#gateMsg').textContent = '啟動失敗：' + (e.message || e) + '（第一次開啟需要網路）';
});
$('#signinBtn').addEventListener('click', async () => {
  try { await St.signIn(); } catch (e) { toast('登入失敗：' + (e.code || e.message), { err: true }); }
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
