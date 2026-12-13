// 計算核心：手續費、成本法、損益、報酬率、持有區段（沿用舊版 GAS 規則）
export const TYPES = ['普通買進', '定期定額買進', '普通賣出'];
export const DEF = {
  discount: 0.3,    // 手續費折扣（0.3 = 3 折）
  minFee: 1,        // 一般交易最低手續費
  dcaFee: 1,        // 定期定額每筆手續費
  stockTax: 0.003,  // 一般股票證交稅
  etfTax: 0.001,    // ETF 證交稅
  bondTax: 0,       // 債券 ETF 證交稅（目前免徵）
  method: 'avg',    // 成本法：avg 平均成本 / fifo 先進先出
  capital: 0,       // 股票水位：操作本金
  capitalPnl: 1,    // 1＝總資金自動加上已實現損益
  warnLevel: 80,    // 水位警戒線（%），0＝不顯示
  waterEtf: '',     // 也算進水位的 ETF 代碼（逗號分隔）
};

export const isSell = t => t === '普通賣出';
export const isEtf = c => /^00/.test(c);
export const isBondEtf = c => /^00\d{2,4}B$/i.test(c);

export function taxRate(code, s) {
  return isBondEtf(code) ? s.bondTax : isEtf(code) ? s.etfTax : s.stockTax;
}

export function calcFees(type, code, price, qty, s) {
  const amt = price * qty;
  if (type === '定期定額買進') return { fee: s.dcaFee, tax: 0 };
  const fee = Math.max(s.minFee, Math.floor(amt * 0.001425 * s.discount + 1e-9));
  const tax = isSell(type) ? Math.floor(amt * taxRate(code, s) + 1e-9) : 0;
  return { fee, tax };
}

// 同一天的交易：依 seq（輸入順序）排；舊資料沒有 seq 時用建立時間
const orderKey = t => (t.seq != null ? Number(t.seq) : (t.createdAt ? Date.parse(t.createdAt) : 0));

export function sortTrades(trades) {
  return trades.map((t, i) => ({ ...t, _i: i })).sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : (orderKey(a) - orderKey(b)) || (a._i - b._i));
}

export function compute(trades, method) {
  const list = sortTrades(trades);
  const pos = {}, rows = [];
  for (const t of list) {
    const amt = t.price * t.qty;
    const sell = isSell(t.type);
    const cash = sell ? amt - t.fee - t.tax : -(amt + t.fee);
    const p = pos[t.code] || (pos[t.code] = { code: t.code, name: '', shares: 0, cost: 0, lots: [], realized: 0, basis: 0, periods: [] });
    if (t.name) p.name = t.name;
    let pnl = null, pnlAuto = null, warn = false, basis = null;
    if (!sell) {
      if (p.shares < 1e-9) p.periods.push({ start: t.date, end: null, buys: 0, sells: 0, pnl: 0, basis: 0, unknown: false });
      p.periods[p.periods.length - 1].buys++;
      p.shares += t.qty; p.cost += amt + t.fee;
      p.lots.push({ q: t.qty, u: (amt + t.fee) / t.qty });
    } else {
      const short = p.shares < t.qty - 1e-9;       // 庫存不足：更早的買進紀錄沒記
      if (!short) {
        let costSold;
        if (method === 'fifo') {
          let need = t.qty; costSold = 0;
          while (need > 1e-9 && p.lots.length) {
            const l = p.lots[0], take = Math.min(l.q, need);
            costSold += take * l.u; l.q -= take; need -= take;
            if (l.q <= 1e-9) p.lots.shift();
          }
        } else {
          costSold = p.cost * (t.qty / p.shares);
        }
        pnlAuto = cash - costSold;
        p.shares -= t.qty; p.cost -= costSold;
      } else if (t.pnlManual != null) {
        p.shares = 0; p.cost = 0; p.lots = [];       // 有手動損益：把記錄到的庫存一併賣光
      }
      pnl = t.pnlManual != null ? t.pnlManual : pnlAuto;
      if (pnl == null) warn = true;
      else {
        basis = cash - pnl;                          // 這筆賣出的成本（手動損益時反推）
        p.realized += pnl;
        if (basis > 0) p.basis += basis;
      }
      const cp = p.periods[p.periods.length - 1];
      if (cp && !cp.end) {
        cp.sells++;
        if (pnl == null) cp.unknown = true; else { cp.pnl += pnl; if (basis > 0) cp.basis += basis; }
      }
      if (p.shares < 1e-9) { p.shares = 0; p.cost = 0; p.lots = []; if (cp && !cp.end) cp.end = t.date; }
    }
    const ret = pnl != null && basis > 0 ? pnl / basis : null;
    rows.push({ ...t, amt, cash, pnl, pnlAuto, warn, basis, ret, manual: t.pnlManual != null });
  }
  return { rows, pos };
}

// 報酬率：損益 ÷ 賣出成本
export const retOf = (pnl, basis) => (basis > 0 ? pnl / basis : null);
