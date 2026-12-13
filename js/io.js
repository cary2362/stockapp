// 匯入／匯出：
//  1. 舊版 GAS 試算表（下載成 .xlsx，含「交易」「設定」分頁）→ 保留原本 ID、順序、手動損益與設定
//  2. 券商對帳單 Excel／CSV（每個月一個分頁那種）
//  3. 本 App 的備份 JSON
import { DEF, isSell, calcFees, compute } from './calc.js';

const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
let xlsxPromise = null;
export function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxPromise) {
    xlsxPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = XLSX_URL;
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => { xlsxPromise = null; reject(new Error('Excel 讀取元件載入失敗（需要網路）')); };
      document.head.appendChild(s);
    });
  }
  return xlsxPromise;
}

export const toNum = s => { const n = parseFloat(String(s == null ? '' : s).replace(/[,\s]/g, '')); return isNaN(n) ? null : n; };
const pad2 = n => String(n).padStart(2, '0');
const dateIso = d => { const x = new Date(d.getTime() + 12 * 3600e3); return x.getFullYear() + '-' + pad2(x.getMonth() + 1) + '-' + pad2(x.getDate()); };
const normDate = v => {
  if (v instanceof Date) return dateIso(v);
  const m = String(v == null ? '' : v).match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  return m ? `${m[1]}-${pad2(m[2])}-${pad2(m[3])}` : null;
};
const normCode = v => typeof v === 'number' ? String(v).padStart(4, '0') : String(v == null ? '' : v).trim().toUpperCase();

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',' || c === '\t') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

function sheetGrid(XLSX, ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' })
    .filter(row => row.some(x => String(x).trim() !== ''));
}

/* ---------- 1. 舊版股票帳試算表 ---------- */
export function isLegacyWorkbook(wb) {
  const ws = wb.Sheets['交易'];
  return !!ws && ws.A1 && String(ws.A1.v).trim() === 'ID';
}
export function parseLegacyWorkbook(XLSX, wb) {
  const grid = sheetGrid(XLSX, wb.Sheets['交易']);
  const [head, ...body] = grid;
  const col = name => head.findIndex(h => String(h).trim() === name);
  const c = { id: col('ID'), date: col('日期'), code: col('代碼'), name: col('名稱'), type: col('類型'), price: col('價格'),
    qty: col('數量'), fee: col('手續費'), tax: col('證交稅'), note: col('備註'), pnl: col('手動損益') };
  const trades = []; let bad = 0;
  body.forEach((r, i) => {
    const date = normDate(r[c.date]), code = normCode(r[c.code]);
    const price = toNum(r[c.price]), qty = toNum(r[c.qty]);
    if (!r[c.id] || !date || !code || !(price > 0) || !(qty > 0)) { bad++; return; }
    const pnl = c.pnl >= 0 ? r[c.pnl] : '';
    trades.push({
      id: String(r[c.id]).trim(), date, code, name: String(r[c.name] || '').trim(), type: String(r[c.type]).trim(),
      price, qty, fee: toNum(r[c.fee]) || 0, tax: toNum(r[c.tax]) || 0, note: String(c.note >= 0 ? r[c.note] || '' : '').trim(),
      pnlManual: pnl === '' || pnl == null ? null : toNum(pnl),
      seq: i + 1,                                  // 保留試算表的列順序（同一天先買後賣才不會算錯）
    });
  });
  let settings = null;
  const ss = wb.Sheets['設定'];
  if (ss) {
    settings = {};
    sheetGrid(XLSX, ss).forEach(r => {
      const k = String(r[0]).trim();
      if (k in DEF && r[1] !== '') settings[k] = typeof DEF[k] === 'number' ? Number(r[1]) : String(r[1]);
    });
    if (!Object.keys(settings).length) settings = null;
  }
  return { trades, settings, bad };
}

/* ---------- 2. 券商 Excel／CSV ---------- */
function headerIndex(head) {
  const find = (...names) => head.findIndex(h => names.some(n => h.includes(n)));
  return { code: find('股票代碼', '代碼', '股票'), type: find('交易類型', '類型'), date: find('交易日期', '日期'),
    price: find('價格', '單價'), qty: find('數量', '股數'), fee: find('手續費'), tax: find('證交稅'), name: find('名稱'), note: find('備註'), pnl: find('損益') };
}
const isHeaderRow = cells => cells.some(h => h.includes('代碼') || h === '股票') && cells.some(h => h.includes('價格') || h.includes('單價'));

// blocks：[{name, grid}]，每個分頁（或貼上的整段文字）一個區塊；區塊內只要遇到標題列就重新對欄位
export function buildImportBlocks(blocks, existing, settings) {
  const ok = []; let bad = 0, foundHeader = false, missing = null; const sheets = [];
  for (const blk of blocks) {
    let ci = null, n = 0;
    for (const r of blk.grid) {
      const cells = r.map(h => String(h == null ? '' : h).trim());
      if (isHeaderRow(cells)) {
        const idx = headerIndex(cells);
        if ([idx.code, idx.type, idx.date, idx.price, idx.qty].some(i => i < 0)) { missing = '標題列缺少必要欄位（股票代碼、交易類型、交易日期、價格、數量）'; ci = null; }
        else { ci = idx; foundHeader = true; }
        continue;
      }
      if (!ci) continue;
      const cell = i => i >= 0 && r[i] != null ? (r[i] instanceof Date ? dateIso(r[i]) : String(r[i]).trim()) : '';
      let codeRaw = cell(ci.code);
      if (typeof r[ci.code] === 'number') codeRaw = String(r[ci.code]).padStart(4, '0');   // Excel 把 0050 存成數字 50
      const cm = codeRaw.match(/^([0-9]{4,6}[A-Za-z]?)\s*(.*)$/);
      const date = normDate(r[ci.date] instanceof Date ? r[ci.date] : cell(ci.date));
      const ty = cell(ci.type);
      const type = ty.includes('定期') ? '定期定額買進' : ty.includes('賣') ? '普通賣出' : ty.includes('買') ? '普通買進' : null;
      const price = toNum(cell(ci.price)), qty = toNum(cell(ci.qty));
      if (!cm || !date || !type || !(price > 0) || !(qty > 0)) { if (codeRaw || cell(ci.date)) bad++; continue; }
      const code = cm[1].toUpperCase(), name = (cell(ci.name) || cm[2] || '').trim();
      const auto = calcFees(type, code, price, qty, settings);
      let fee, tax;
      const givenFee = toNum(cell(ci.fee)), givenTax = ci.tax >= 0 ? toNum(cell(ci.tax)) : null;
      if (givenTax != null) { fee = givenFee == null ? auto.fee : givenFee; tax = givenTax; }
      else if (givenFee == null) { fee = auto.fee; tax = auto.tax; }
      else if (isSell(type)) { tax = auto.tax; fee = Math.max(0, givenFee - tax); }   // Excel 的手續費欄＝手續費＋證交稅
      else { fee = givenFee; tax = 0; }
      ok.push({ date, code, name, type, price, qty, fee, tax, note: cell(ci.note), pnlManual: null, excelPnl: ci.pnl >= 0 ? toNum(cell(ci.pnl)) : null });
      n++;
    }
    if (n) sheets.push({ name: blk.name, n });
  }
  if (!foundHeader) return { ok: [], bad, dup: 0, sheets, err: missing || '找不到標題列（需要有「股票代碼」「價格」等欄位的那一列）' };
  // 略過已存在的重複資料（同日期、代碼、類型、價格、數量）
  const key = t => [t.date, t.code, t.type, t.price, t.qty].join('|');
  const have = {}; existing.forEach(t => have[key(t)] = (have[key(t)] || 0) + 1);
  let dup = 0; const fresh = [];
  ok.forEach(t => { const k = key(t); if (have[k] > 0) { have[k]--; dup++; } else fresh.push(t); });
  return { kind: 'rows', ok: fresh, bad, dup, sheets, err: null };
}

export const buildImportText = (text, existing, settings) => buildImportBlocks([{ name: '', grid: parseCSV(text) }], existing, settings);

// 讀檔：自動判斷是舊版試算表、券商 Excel、CSV 或備份 JSON
export async function readImportFile(file, existing, settings) {
  if (/\.json$/i.test(file.name)) return { kind: 'backup', ...parseBackup(await file.text()) };
  if (/\.xlsx?$/i.test(file.name)) {
    const XLSX = await loadXLSX();
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    if (isLegacyWorkbook(wb)) return { kind: 'legacy', ...parseLegacyWorkbook(XLSX, wb) };
    return buildImportBlocks(wb.SheetNames.map(nm => ({ name: nm, grid: sheetGrid(XLSX, wb.Sheets[nm]) })), existing, settings);
  }
  return buildImportText(await file.text(), existing, settings);
}

// 匯入後哪些賣出會因為「找不到買進紀錄」算不出損益，且 Excel 有給損益的 → 回傳它們在 list 的索引
export function excelPnlPicks(list, existing, method) {
  const off = existing.length;
  const calc = compute(existing.concat(list.map((t, i) => ({ ...t, id: 'tmp' + i, pnlManual: null, seq: 9e15 + i }))), method);
  const picks = [];
  calc.rows.forEach(r => { if (r._i >= off && r.warn && list[r._i - off].excelPnl != null) picks.push(r._i - off); });
  return picks;
}

/* ---------- 3. 備份 ---------- */
export function backupJson(trades, settings) {
  return JSON.stringify({ app: 'stockapp', version: 1, exportedAt: new Date().toISOString(), settings, trades }, null, 1);
}
export function parseBackup(text) {
  let j;
  try { j = JSON.parse(text); } catch { return { err: '這不是有效的備份檔（JSON 格式錯誤）' }; }
  if (!j || j.app !== 'stockapp' || !Array.isArray(j.trades)) return { err: '這不是股票帳的備份檔' };
  const trades = j.trades.filter(t => t && t.id && t.date && t.code);
  return { trades, settings: j.settings || null, exportedAt: j.exportedAt, bad: j.trades.length - trades.length };
}
export function download(name, text, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
