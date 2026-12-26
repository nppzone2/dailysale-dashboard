/* ===== Data engine: nhận diện file, chuẩn hoá & gộp vào STATE ===== */
const KINDS = {
  items:   { label: 'Item Master',              need: ['ShortCode', 'BrandGroup', 'hl'] },
  hist:    { label: 'Target Total (lịch sử)',   need: ['Target (Case)', 'calendar_month', 'Distributor_Name'] },
  target:  { label: 'Target Current Month',     need: ['Ref', 'Alpha_Name', ['Unit', 'Target Sale In']] },
  hist2:   { label: 'Target Total (lịch sử, dạng dài Sales_Target)', need: ['Sales_Target', ['Calendar_month', 'calendar_month'], 'Distributor_Name'] },
  sales:   { label: 'Sale In/Out theo tháng (Case, dạng dài)', need: ['Customer_Name', 'TypeName', 'Calendar_Month', 'ValueFormat'] },
  si:      { label: 'SO Invoice (Sale In)',     need: ['InvoiceNumber', ['UOM_Invoice', 'Sales_Volume'], 'Date_ID'] },
  so:      { label: 'SaleOut by Seller',        need: ['Seller_Name', 'Outlet_ID', 'UOM'] },
  alloc:   { label: 'Allocation Current Month', need: ['WEEK', 'Alpha_Name', 'Allocation'] },
  outl:    { label: 'Outlet Allocation (danh sách outlet + L3M)', need: ['OutletID', 'Supplier Name', 'HS2 (L3M)', 'TS25 (L3M)', 'Other SKU (L3M)'] },
  allocdates: { label: 'Allocation · Upload Date', need: ['WEEK', 'WEEK No'] },
  orders:  { label: 'Online Order (SO chờ giao)', need: ['Order Number', 'Status', 'ShortCode', 'Sum of Case'] },
  ostat:   { label: 'Điều chỉnh trạng thái Online Order', need: ['SO_Number', 'New_Status'] },
  sodd:    { label: 'SaleOut by DeliveryDate', need: ['Seller_Name', 'Outlet_ID', 'FullDelivDateTime', 'Quantity'] },
  aso:     { label: 'Active ASO (danh sách outlet đầu tháng)', need: ['OutletID', 'Outlet_Type', 'Distributor_Name', 'StartDate'] },
  stock:   { label: 'Tồn kho theo ngày (Inventory)', need: ['Alpha_Name', 'ShortCode', ['Sum of Stock', 'Stock']] },
  ref:     { label: 'Tham chiếu xe (Ontop HL, HL của 1 xe)', need: ['NPP', ['HL của 1 xe', 'HL trên 1 xe', 'HL/xe', 'HL/Xe']] },
  sbd:     { label: 'Dis Sale by Date (Sale In theo ngày order)', need: [['Order Date', 'OrderDate'], ['Calendar_Day_Name', 'ConfirmDate', 'Invoice Date', 'InvoiceDate'], 'ShortCode', 'Unit'] }
};
const KIND_ORDER = ['items', 'hist', 'hist2', 'sales', 'si', 'sbd', 'so', 'sodd', 'orders', 'ostat', 'alloc', 'allocdates', 'outl', 'target', 'stock', 'aso', 'ref'];

function cleanStr(v) { return v == null ? '' : String(v).trim(); }
function num(v) { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; }
function nppCode(name) { return cleanStr(name).split('-')[0].trim(); }
function nppFull(name) { const s = cleanStr(name); const i = s.indexOf('-'); return i < 0 ? s : s.slice(i + 1).trim(); }

/* Tìm dòng tiêu đề trong 15 dòng đầu, trả về {kind, header, rows} */
function detect(aoa) {
  for (let r = 0; r < Math.min(15, aoa.length); r++) {
    const row = (aoa[r] || []).map(cleanStr);
    for (const k of Object.keys(KINDS)) {
      if (KINDS[k].need.every(n => Array.isArray(n) ? n.some(x => row.includes(x)) : row.includes(n))) {
        const idx = {}; row.forEach((h, i) => { if (h && !(h in idx)) idx[h] = i; });
        const rows = aoa.slice(r + 1).filter(x => x && x.some(v => v != null && v !== ''));
        const pre = aoa.slice(0, r).flat().filter(v => typeof v === 'string').join(' ');
        return { kind: k, idx, rows, pre };
      }
    }
  }
  return null;
}

function emptyState() {
  return { v: 1, updatedAt: {}, items: {}, npps: {}, months: {}, cur: { month: '', target: [], si: {}, so: {}, alloc: [], outl: [] } };
}

function touchNpp(state, rawName, area, dis) {
  const c = nppCode(rawName); if (!c) return c;
  const n = state.npps[c] || (state.npps[c] = { name: '', area: '' });
  const full = nppFull(rawName); if (full && full !== c) n.name = full;
  if (area) n.area = cleanStr(area);
  if (dis != null && cleanStr(dis)) n.dis = cleanStr(dis).replace(/\.0+$/, '');
  return c;
}

/* Trước khi sang tháng mới: lưu tháng đang chạy (Target, Sale In, Sale Out lũy kế) vào kho tháng cũ,
   để tab Target và các so sánh vẫn xem được. Không ghi đè nếu tháng đó đã có số chốt từ file Target Total. */
function archiveCur(state) {
  const c = state.cur; if (!c || !/^\d{6}$/.test(c.month || '')) return;
  // Order Detail của tháng đang chạy -> kho lịch sử (không ghi đè file tháng đó đã upload riêng)
  if (c.sod && (c.sod.lines || []).length) (state._odHist = state._odHist || {})[c.month] = { ...c.sod, auto: true };
  if (state.months && state.months[c.month] && !state.months[c.month].auto) return;
  const hl = sc => (state.items[sc] && state.items[sc].hl) || 0;
  const by = {}; const row = (n, sc) => by[n + '|' + sc] || (by[n + '|' + sc] = [n, sc, 0, 0, 0, 0, 0, 0]);
  (c.target || []).forEach(([n, sc, t]) => { const r = row(n, sc); r[2] += t; r[3] += t * hl(sc); });
  Object.values(c.si || {}).forEach(day => day.forEach(([n, sc, v]) => { const r = row(n, sc); r[4] += v; r[5] += v * hl(sc); }));
  const soD = Object.keys(c.so || {}).sort().pop();
  if (soD) (c.so[soD].rows || []).forEach(([n, sc, v]) => { const r = row(n, sc); r[6] += v; r[7] += v * hl(sc); });
  const rows = Object.values(by); if (!rows.length) return;
  state.months = state.months || {};
  state.months[c.month] = { rows, at: new Date().toISOString(), auto: true };
}
function resetCur(state, month) {
  archiveCur(state);
  // Outlet Allocation là danh sách theo tháng: đổi tháng (upload Allocation tháng mới) không xoá danh sách đã upload
  state.cur = { month, target: [], si: {}, so: {}, alloc: [], outl: (state.cur && state.cur.outl) || [] };
}

/* opts: { month: 'YYYYMM' (tháng hiện hành cho Target/Allocation), soDate: 'YYYYMMDD', now: ISO } */
function applyParsed(state, p, opts = {}) {
  const now = opts.now || new Date().toISOString();
  const g = (row, col) => row[p.idx[col]];
  const has = col => col in p.idx;
  const msg = { kind: p.kind, label: KINDS[p.kind].label, rows: p.rows.length, note: '' };

  if (p.kind === 'items') {
    const items = {};
    p.rows.forEach(r => {
      const sc = cleanStr(g(r, 'ShortCode')); if (!sc) return;
      const hl = g(r, 'hl');
      items[sc] = { b: has('BrandFamily') ? cleanStr(g(r, 'BrandFamily')) : has('BrandName') ? cleanStr(g(r, 'BrandName')) : '', bg: cleanStr(g(r, 'BrandGroup')), g: has('Group') ? cleanStr(g(r, 'Group')) : '', hl: hl == null || hl === '' ? null : num(hl) };
    });
    state.items = items; msg.note = Object.keys(items).length + ' mã SKU';
  }

  if (p.kind === 'hist') {
    const by = {};
    p.rows.forEach(r => {
      const m = cleanStr(g(r, 'calendar_month')).slice(0, 6); const sc = cleanStr(g(r, 'ShortCode'));
      if (!/^\d{6}$/.test(m) || !sc) return;
      const c = touchNpp(state, g(r, 'Distributor_Name'), has('Area') ? g(r, 'Area') : '');
      (by[m] = by[m] || []).push([c, sc,
        num(g(r, 'Target (Case)')), num(g(r, 'Target (Htls)')),
        num(g(r, 'Sales In (Case)')), num(g(r, 'Sales In (Htls)')),
        num(g(r, 'Sales Out (Case)')), num(g(r, 'Sales Out (Htls)'))]);
    });
    Object.keys(by).forEach(m => { state.months[m] = { rows: by[m], at: now }; });
    msg.note = 'Tháng ' + Object.keys(by).map(fmtMonth).join(', ');
  }

  if (p.kind === 'hist2') {
    // Target Total dạng dài (export Power BI mới): Sales_Target / Sales_In_Actual / Sales_Out_Actual theo Case, HL tính từ Item Master.
    const by = {}; const hlOf = sc => { const it = state.items[sc]; return it && it.hl ? it.hl : 0; };
    const mh = has('Calendar_month') ? 'Calendar_month' : 'calendar_month';
    p.rows.forEach(r => {
      const m = cleanStr(g(r, mh)).slice(0, 6); const sc = cleanStr(g(r, 'ShortCode'));
      if (!/^\d{6}$/.test(m) || !sc) return;
      const c = touchNpp(state, g(r, 'Distributor_Name'), has('Area') ? g(r, 'Area') : '');
      const k = c + '|' + sc; const hl = hlOf(sc);
      const mm = by[m] || (by[m] = {}); const x = mm[k] || (mm[k] = [c, sc, 0, 0, 0, 0, 0, 0]);
      const t = num(g(r, 'Sales_Target')), si = num(g(r, 'Sales_In_Actual')), so = num(g(r, 'Sales_Out_Actual'));
      x[2] += t; x[3] += t * hl; x[4] += si; x[5] += si * hl; x[6] += so; x[7] += so * hl;
    });
    Object.keys(by).forEach(m => { state.months[m] = { rows: Object.values(by[m]), at: now }; });
    msg.note = 'Tháng ' + Object.keys(by).map(fmtMonth).join(', ');
  }

  if (p.kind === 'sales') {
    // Dữ liệu năm trước (Sale In/Out theo case, mỗi dòng 1 NPP x SKU x tháng x loại). Lưu với cờ ly để không lẫn vào Target.
    const by = {}; const hlOf = sc => { const it = state.items[sc]; return it && it.hl ? it.hl : 0; };
    p.rows.forEach(r => {
      const t = cleanStr(g(r, 'TypeName')).toLowerCase().replace(/\s+/g, '');
      const isSi = t === 'salein', isSo = t === 'saleout';
      if (!isSi && !isSo) return; // bỏ dòng %Out vs In
      const m = cleanStr(g(r, 'Calendar_Month')).slice(0, 6); const sc = cleanStr(g(r, 'Search_Text'));
      if (!/^\d{6}$/.test(m) || !sc) return;
      const c = touchNpp(state, g(r, 'Customer_Name'), '');
      const mm = by[m] || (by[m] = {}); const k = c + '|' + sc;
      const row = mm[k] || (mm[k] = [c, sc, 0, 0, 0, 0, 0, 0]);
      const v = num(g(r, 'ValueFormat')); const hl = v * hlOf(sc);
      if (isSi) { row[4] += v; row[5] += hl; } else { row[6] += v; row[7] += hl; }
    });
    Object.keys(by).forEach(m => {
      const rows = Object.values(by[m]).map(r => [r[0], r[1], 0, 0, +r[4].toFixed(3), +r[5].toFixed(4), +r[6].toFixed(3), +r[7].toFixed(4)]);
      state.months[m] = { rows, at: now, ly: true };
    });
    msg.note = 'Năm trước: ' + Object.keys(by).map(fmtMonth).join(', ') + (Object.keys(by).length ? '' : ' (không có dòng SaleIn/SaleOut)');
  }

  if (p.kind === 'si') {
    const si = {}; let maxM = '';
    const inv = {}; const lines = []; const ship = {};
    // Nhận diện đơn vị UOM_Invoice: file có thể xuất theo Case hoặc theo HL.
    // Theo HL khi phần lớn giá trị là số lẻ và chia cho hệ số HL của SKU ra số Case chẵn.
    const hlOf = sc => { const it = state.items[cleanStr(sc)]; return it && it.hl ? it.hl : 0; };
    // Từ file SO Invoice Amount: Sales_Volume là số Case; dòng Sales_Amount = 0 là hàng Gratis, không tính vào Sale In.
    const qcol = has('UOM_Invoice') ? 'UOM_Invoice' : 'Sales_Volume';
    const paid = p.rows.filter(r => !(has('Sales_Amount') && num(g(r, 'Sales_Amount')) <= 0));
    const gratisN = p.rows.length - paid.length;
    const vals = paid.map(r => [num(g(r, qcol)), hlOf(g(r, 'ShortCode'))]).filter(([v]) => v);
    const nonInt = vals.filter(([v]) => Math.abs(v - Math.round(v)) > 1e-6).length;
    const fitHl = vals.filter(([v, h]) => h && Math.abs(v / h - Math.round(v / h)) < 0.02).length;
    const isHl = vals.length > 0 && nonInt / vals.length > 0.5 && fitHl / vals.length > 0.8;
    const noHl = new Set();
    const qtyOf = r => { const v = num(g(r, qcol)); if (!isHl) return v; const h = hlOf(g(r, 'ShortCode')); if (!h) { noHl.add(cleanStr(g(r, 'ShortCode'))); return 0; } return Math.round(v / h * 1000) / 1000; };
    paid.forEach(r => {
      const d = cleanStr(g(r, 'Date_ID')).replace(/\D/g, '').slice(0, 8); const sc = cleanStr(g(r, 'ShortCode'));
      if (d.length !== 8 || !sc) return;
      if (d.slice(0, 6) > maxM) maxM = d.slice(0, 6);
      const c = touchNpp(state, g(r, 'Distributor_Name'), has('Area_Name') ? g(r, 'Area_Name') : '', has('Distributor_ID') ? g(r, 'Distributor_ID') : null);
      const day = si[d] || (si[d] = {});
      const q = qtyOf(r);
      day[c + '|' + sc] = (day[c + '|' + sc] || 0) + q;
      (inv[d + '|' + c] = inv[d + '|' + c] || new Set()).add(cleanStr(g(r, 'InvoiceNumber')));
      const st = has('ShipTo') ? cleanStr(g(r, 'ShipTo')) : ''; if (st && has('ShipTo_Name')) ship[st] = cleanStr(g(r, 'ShipTo_Name'));
      lines.push([d, c, cleanStr(g(r, 'InvoiceNumber')), has('Document Type') ? cleanStr(g(r, 'Document Type')) : '', st, sc, q]);
    });
    if (maxM && maxM !== state.cur.month) {
      const keepTarget = opts.month === maxM ? state.cur.target : []; const keepTso = opts.month === maxM ? state.cur.targetSO : null;
      const keepAlloc = opts.month === maxM ? state.cur.alloc : [];
      const keepStock = state.cur.stock && (state.cur.stock.date || '').slice(0, 6) === maxM ? state.cur.stock : null;
      const keepAso = state.cur.aso && state.cur.aso.month === maxM ? state.cur.aso : null;
      const keepStockH = Object.fromEntries(Object.entries(state.cur.stockH || {}).filter(([d]) => d.slice(0, 6) === maxM));
      resetCur(state, maxM); state.cur.target = keepTarget; if (keepTso) state.cur.targetSO = keepTso; state.cur.alloc = keepAlloc; if (keepStock) state.cur.stock = keepStock; if (Object.keys(keepStockH).length) state.cur.stockH = keepStockH; if (keepAso) state.cur.aso = keepAso;
    }
    // Hàng Gratis (Sales_Amount = 0): lưu riêng để dashboard bật/tắt cộng vào Sale In
    const gr = {};
    if (has('Sales_Amount')) p.rows.filter(r => num(g(r, 'Sales_Amount')) <= 0).forEach(r => {
      const d = cleanStr(g(r, 'Date_ID')).replace(/\D/g, '').slice(0, 8); const sc = cleanStr(g(r, 'ShortCode'));
      if (d.length !== 8 || !sc || d.slice(0, 6) !== state.cur.month) return;
      const c = touchNpp(state, g(r, 'Distributor_Name'), has('Area_Name') ? g(r, 'Area_Name') : '', has('Distributor_ID') ? g(r, 'Distributor_ID') : null);
      const day = gr[d] || (gr[d] = {}); day[c + '|' + sc] = (day[c + '|' + sc] || 0) + qtyOf(r); });
    state.cur.siG = Object.fromEntries(Object.entries(gr).map(([d, m]) => [d, Object.entries(m).filter(([, v]) => v).map(([k, v]) => { const [c, sc] = k.split('|'); return [c, sc, v]; })]));
    const out = {};
    Object.keys(si).filter(d => d.slice(0, 6) === state.cur.month).forEach(d => {
      out[d] = Object.entries(si[d]).map(([k, v]) => { const [c, sc] = k.split('|'); return [c, sc, v]; });
    });
    const invOut = {};
    Object.entries(inv).forEach(([k, s]) => { if (k.slice(0, 6) === state.cur.month) invOut[k] = s.size; });
    state.cur.si = out; state.cur.inv = invOut;
    state.cur.lines = lines.filter(l => l[0].slice(0, 6) === state.cur.month).sort((a, b) => (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2])); state.cur.ship = ship;
    const days = Object.keys(out).sort();
    msg.note = (days.length ? ('Ngày ' + fmtDate(days[0]) + ' → ' + fmtDate(days[days.length - 1])) : 'Không có dòng thuộc tháng hiện hành') + (isHl ? ' · ' + qcol + ' theo HL, đã quy đổi sang Case' : ' · ' + qcol + ' theo Case') + (gratisN ? ' · bỏ qua ' + gratisN + ' dòng Gratis (Sales Amount = 0)' : '') + (noHl.size ? ' · thiếu hệ số HL: ' + [...noHl].join(', ') : '');
  }

  if (p.kind === 'so') {
    const agg = {}, seg = {}, outlets = {}, segOut = {}, segB = {}, segBOut = {}, outB = {};
    const tc = s => s ? s.toLowerCase().replace(/(^|\s)\S/g, x => x.toUpperCase()) : '';
    let month = '';
    p.rows.forEach(r => {
      const sc = cleanStr(g(r, 'ShortCode')); if (!sc) return;
      if (has('Calendar_Month')) month = cleanStr(g(r, 'Calendar_Month')).slice(0, 6) || month;
      const c = touchNpp(state, g(r, 'Seller_Name'), has('Area_Name') ? g(r, 'Area_Name') : '', has('Seller_ID') ? g(r, 'Seller_ID') : null);
      const q = num(g(r, 'UOM')); const o = cleanStr(g(r, 'Outlet_ID'));
      const s = has('Outlet_Segment') ? cleanStr(g(r, 'Outlet_Segment')) || 'Khác' : 'Khác';
      agg[c + '|' + sc] = (agg[c + '|' + sc] || 0) + q;
      seg[c + '|' + s] = (seg[c + '|' + s] || 0) + q;
      (outlets[c] = outlets[c] || new Set()).add(o);
      (segOut[c + '|' + s] = segOut[c + '|' + s] || new Set()).add(o);
      const b = (state.items[sc] && state.items[sc].b) || (has('Brand_Name') ? tc(cleanStr(g(r, 'Brand_Name'))) : '') || 'Khác';
      segB[c + '|' + s + '|' + b] = (segB[c + '|' + s + '|' + b] || 0) + q;
      (segBOut[c + '|' + s + '|' + b] = segBOut[c + '|' + s + '|' + b] || new Set()).add(o);
      (outB[c + '|' + b] = outB[c + '|' + b] || new Set()).add(o);
    });
    if (month && /^\d{6}$/.test(month) && month !== state.cur.month && month > (state.cur.month || '')) resetCur(state, month);
    const siDays = Object.keys(state.cur.si || {}).sort();
    const date = opts.soDate || siDays[siDays.length - 1] || todayKey();
    state.cur.so[date] = {
      rows: Object.entries(agg).map(([k, v]) => { const [c, sc] = k.split('|'); return [c, sc, v]; }),
      seg: Object.entries(seg).map(([k, v]) => { const [c, s] = k.split('|'); return [c, s, segOut[k].size, v]; }),
      out: Object.entries(outlets).map(([c, s]) => [c, s.size]),
      segB: Object.entries(segB).map(([k, v]) => { const [c, s, b] = k.split('|'); return [c, s, b, segBOut[k].size, v]; }),
      outB: Object.entries(outB).map(([k, s]) => { const [c, b] = k.split('|'); return [c, b, s.size]; }),
      at: now
    };
    msg.note = 'Snapshot MTD ngày ' + fmtDate(date);
  }

  if (p.kind === 'alloc') {
    const m = opts.month || state.cur.month;
    if (m && m !== state.cur.month) resetCur(state, m);
    const batchCols = Object.keys(p.idx).filter(h => /^batch\s*\d+$/i.test(h)).sort((a, b) => parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, '')));
    state.cur.alloc = p.rows.map(r => {
      const c = cleanStr(g(r, 'Alpha_Name')); const sc = cleanStr(g(r, 'ShortCode'));
      if (!c || !sc) return null;
      const n = state.npps[c] || (state.npps[c] = { name: '', area: '' });
      if (has('AREA') && g(r, 'AREA')) n.area = cleanStr(g(r, 'AREA'));
      const bs = batchCols.map(b => { const v = r[p.idx[b]]; return v == null || v === '' ? null : num(v); });
      // Tổng allocation = tổng các Batch (kể cả Batch thêm sau) nếu có; không có batch thì dùng cột Allocation
      const hasB = bs.some(v => v != null); const total = hasB ? bs.reduce((a, v) => a + (v || 0), 0) : num(g(r, 'Allocation'));
      const cpCol = ['CP/Ecom', 'CP_Ecom', 'CP Ecom', 'CP/ECOM'].find(h => has(h)); const cp = cpCol ? num(g(r, cpCol)) : 0; // CP/Ecom trừ khỏi tổng trước khi chia outlet
      return [cleanStr(g(r, 'WEEK')), c, sc, total, bs, cp];
    }).filter(Boolean);
    state.cur.allocBatches = batchCols;
    const wk = [...new Set(state.cur.alloc.map(x => x[0]))];
    msg.note = 'Tuần ' + wk.join(', ');
  }

  if (p.kind === 'sbd') {
    // Calendar_Day_Name = ConfirmDate (ngày ghi nhận), Order Date = OrderDate, WeekOrder nếu có
    const col = (...names) => names.find(n => has(n));
    const cN = col('Distributor_Name', 'Alpha_Name'), cA = col('Zone_Name', 'Area_Name'), cC = col('Calendar_Day_Name', 'ConfirmDate', 'Invoice Date', 'InvoiceDate'),
      cO = col('Order Date', 'OrderDate'), cW = col('WeekOrder', 'Week Order');
    const agg = {};
    p.rows.forEach(r => {
      const c = touchNpp(state, g(r, cN), cA ? g(r, cA) : ''); const sc = cleanStr(g(r, 'ShortCode'));
      const cd = dateKey(g(r, cC)), od = dateKey(g(r, cO)); const w = cW ? cleanStr(g(r, cW)).replace(/^w?/i, '') : '';
      if (!c || !sc || !cd) return;
      const k = [c, cd, od || cd, sc, w ? 'W' + w : ''].join('|'); agg[k] = (agg[k] || 0) + num(g(r, 'Unit'));
    });
    // Chỉ thay các dòng có ngày order nằm trong phạm vi file mới; các ngày khác đã nạp trước đó được giữ lại.
    const newRows = Object.entries(agg).map(([k, v]) => { const [c, cd, od, sc, w] = k.split('|'); return [c, cd, od, sc, v, w]; });
    const ods2 = newRows.map(x => x[2]).filter(Boolean);
    const lo = ods2.length ? ods2.reduce((a, b) => (b < a ? b : a)) : '', hi = ods2.length ? ods2.reduce((a, b) => (b > a ? b : a)) : '';
    const keep = (state.cur.sbd || []).filter(x => !(lo && x[2] >= lo && x[2] <= hi));
    state.cur.sbd = [...keep, ...newRows];
    const ods = state.cur.sbd.map(x => x[2]).sort();
    msg.note = ods.length ? 'Ngày order ' + fmtDate(ods[0]) + ' → ' + fmtDate(ods[ods.length - 1]) + (lo ? ' (cập nhật ' + fmtDate(lo) + ' → ' + fmtDate(hi) + ')' : '') : 'Không có dòng';
  }

  if (p.kind === 'orders') {
    state.cur.orders = p.rows.map(r => {
      const c = cleanStr(has('Distributor') ? g(r, 'Distributor') : '').split('-')[0].trim(); const sc = cleanStr(g(r, 'ShortCode'));
      if (!c || !sc) return null;
      if (!state.npps[c]) state.npps[c] = { name: '', area: '' };
      if (has('Area') && g(r, 'Area') && !state.npps[c].area) state.npps[c].area = cleanStr(g(r, 'Area'));
      const od = ['Order Date', 'OrderDate'].find(h => has(h)), iv = ['Invoice Date', 'InvoiceDate'].find(h => has(h)), sy = Object.keys(p.idx).find(h => /sync/i.test(h));
      const dd = v => { const k = dateKey(v); return k ? k.slice(6, 8) + '/' + k.slice(4, 6) + '/' + k.slice(0, 4) : cleanStr(v); };
      return [c, cleanStr(g(r, 'Order Number')), cleanStr(g(r, 'Status')), sc, num(g(r, 'Sum of Case')),
        od ? dd(g(r, od)) : '', has('Promised Delivery') ? cleanStr(g(r, 'Promised Delivery')) : '', has('Item B.O') ? cleanStr(g(r, 'Item B.O')) : '', iv ? dd(g(r, iv)) : '', sy ? cleanStr(g(r, sy)) : null];
    }).filter(Boolean);
    // File Online Order mới: bỏ mọi điều chỉnh trạng thái trước đó
    state.cur.ordersAt = now; delete state.cur.ordOv;
    msg.note = new Set(state.cur.orders.map(o => o[1])).size + ' đơn';
  }

  // Điều chỉnh trạng thái (Backorder ↔ Order Approve) từ file Admin tải ở dashboard; áp vào Online Order đang có
  if (p.kind === 'ostat') {
    const ok = v => /back\s*-?\s*order/i.test(v) ? 'Backorder' : /approve/i.test(v) ? 'Order Approve' : '';
    const ov = {}; p.rows.forEach(r => { const so = cleanStr(g(r, 'SO_Number')); const st = ok(cleanStr(g(r, 'New_Status'))); if (so && st) ov[so] = st; });
    const have = new Set((state.cur.orders || []).map(o => String(o[1])));
    const use = Object.fromEntries(Object.entries(ov).filter(([so]) => have.has(so)));
    (state.cur.orders || []).forEach(o => { const st = use[String(o[1])]; if (st) { if (o[10] == null) o[10] = o[2]; o[2] = st; } });
    state.cur.ordOv = { ...(state.cur.ordOv || {}), ...use };
    msg.note = `${Object.keys(use).length} đơn đổi trạng thái` + (Object.keys(ov).length > Object.keys(use).length ? ` · bỏ qua ${Object.keys(ov).length - Object.keys(use).length} số SO không có trong Online Order hiện tại` : '');
  }

  if (p.kind === 'allocdates') {
    const cols = Object.keys(p.idx).filter(h => /^batch\s*\d+$/i.test(h)).sort((a, b) => parseInt(a.replace(/\D/g, '')) - parseInt(b.replace(/\D/g, '')));
    const dates = {};
    p.rows.forEach(r => { const w = cleanStr(g(r, 'WEEK')); if (w) dates[w] = cols.map(c => dateKey(r[p.idx[c]])); });
    state.cur.allocDates = dates; state.cur.allocDateCols = cols;
    msg.note = Object.keys(dates).length + ' tuần có lịch chia';
  }

  if (p.kind === 'target') {
    const m = opts.month || state.cur.month;
    if (m && m !== state.cur.month) resetCur(state, m);
    // File 1 cột (Unit): target chung. File 2 cột (Target Sale In, Target Sale Out): lưu riêng target Sale Out
    const two = has('Target Sale In') && has('Target Sale Out');
    const ts = [], tso = [];
    p.rows.forEach(r => {
      const c = cleanStr(g(r, 'Alpha_Name')); const sc = cleanStr(g(r, 'ShortCode'));
      if (!c || !sc) return;
      if (!state.npps[c]) state.npps[c] = { name: '', area: '' };
      ts.push([c, sc, num(g(r, two ? 'Target Sale In' : 'Unit'))]);
      if (two) tso.push([c, sc, num(g(r, 'Target Sale Out'))]);
    });
    state.cur.target = ts; if (two) state.cur.targetSO = tso; else delete state.cur.targetSO;
    const sum = a => Math.round(a.reduce((x, r) => x + r[2], 0));
    msg.note = 'Gán cho tháng ' + fmtMonth(state.cur.month) + (two ? ` · Target Sale In ${sum(ts).toLocaleString('vi-VN')} case · Target Sale Out ${sum(tso).toLocaleString('vi-VN')} case` : ' · một target chung cho Sale In và Sale Out');
  }

  if (p.kind === 'sodd') {
    // Sale Out theo ngày giao hàng (FullDelivDateTime), chi tiết từng đơn. Thay toàn bộ Sale Out của tháng:
    // dựng mốc lũy kế cho từng ngày giao + lưu chi tiết đơn để tải Order Detail.
    const dk = v => { if (v == null || v === '') return ''; if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return d.toISOString().slice(0, 10).replace(/-/g, ''); }
      const t = String(v).trim(); let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + m[2] + m[3]; m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? m[3] + m[2].padStart(2, '0') + m[1].padStart(2, '0') : ''; };
    const tc = x => x ? x.toLowerCase().replace(/(^|\s)\S/g, y => y.toUpperCase()) : '';
    const known = new Set(Object.keys(state.npps)); let skip = 0;
    const L = []; const outlets = {};
    p.rows.forEach(r => {
      const sc = cleanStr(g(r, 'ShortCode')); const d = dk(g(r, 'FullDelivDateTime')); if (!sc || !d) return;
      const c = nppCode(g(r, 'Seller_Name')); if (known.size && !known.has(c)) { skip++; return; }
      touchNpp(state, g(r, 'Seller_Name'), has('Area_Name') ? g(r, 'Area_Name') : '', has('Seller_ID') ? g(r, 'Seller_ID') : null);
      const o = cleanStr(g(r, 'Outlet_ID')); if (o && !outlets[o]) outlets[o] = [has('Outlet_Name') ? cleanStr(g(r, 'Outlet_Name')) : '', has('Outlet_Address') ? cleanStr(g(r, 'Outlet_Address')) : '', has('Outlet_Segment') ? cleanStr(g(r, 'Outlet_Segment')) || 'Khác' : 'Khác'];
      const b = (state.items[sc] && state.items[sc].b) || (has('Brand_Name') ? tc(cleanStr(g(r, 'Brand_Name'))) : '') || 'Khác';
      L.push([c, d, o, has('Source DocNo') ? cleanStr(g(r, 'Source DocNo')) : '', has('DIS DocNo') ? cleanStr(g(r, 'DIS DocNo')) : '', has('OrderFrom') ? cleanStr(g(r, 'OrderFrom')) : '', has('Sales_Type') ? cleanStr(g(r, 'Sales_Type')) : '', has('OrderDate') ? dk(g(r, 'OrderDate')) : '', sc, num(g(r, 'Quantity')), b]);
    });
    // File có dòng giao hàng thuộc tháng đã qua (ví dụ file theo quý): tách theo tháng giao, lưu kho Order Detail lịch sử,
    // không đụng số tháng đang chạy. Chỉ áp dụng khi phần lớn dòng thuộc tháng đã qua; file cập nhật tháng đang chạy
    // có vài dòng lẻ giao cuối tháng trước thì vẫn xử lý như tháng đang chạy (dòng lẻ bỏ qua).
    const CM = state.cur.month || '';
    const histMode = CM && L.filter(l => l[1].slice(0, 6) < CM).length * 2 > L.length;
    if (histMode) {
      const used = new Set(); const byM = {}; let later = 0;
      L.forEach(l => { const m = l[1].slice(0, 6); if (m >= CM) { later++; return; } (byM[m] = byM[m] || []).push(l); });
      const om = [...new Set(L.map(l => (l[7] || l[1]).slice(0, 6)))].sort(); // các tháng đặt hàng file này phủ
      const H = state._odHist = state._odHist || {};
      Object.entries(byM).forEach(([m, ls]) => { ls.sort((a, b) => (a[1] + a[0] + a[3]).localeCompare(b[1] + b[0] + b[3])); const u = new Set(ls.map(l => l[2]));
        const nw = { outlets: Object.fromEntries(Object.entries(outlets).filter(([o]) => u.has(o))), lines: ls.map(l => l.slice(0, 10)), orderMonths: om };
        // cùng một lần chạy có nhiều file quý: ghép tháng giao nằm ở 2 file, chỉ thay dòng thuộc tháng đặt hàng file sau phủ
        const pv = H[m]; if (pv && !pv.auto) { const os = new Set(om); const keep = pv.lines.filter(l => !os.has(String(l[7] || l[1]).slice(0, 6)));
          nw.lines = keep.concat(nw.lines).sort((a, b) => (a[1] + a[0] + a[3]).localeCompare(b[1] + b[0] + b[3])); nw.outlets = { ...pv.outlets, ...nw.outlets };
          nw.orderMonths = [...new Set([...(pv.orderMonths || []), ...om])].sort(); }
        H[m] = nw; });
      const ms = Object.keys(byM).sort();
      msg.note = `Order Detail lưu để tải theo tháng: ${ms.map(m => fmtMonth(m) + ' (' + byM[m].length + ' dòng)').join(', ')}` + (later ? ` · bỏ ${later} dòng giao từ tháng đang chạy` : '') + (skip ? ` · bỏ qua ${skip} dòng của NPP ngoài HCM Zone 2` : '');
    } else {
    const maxM = L.reduce((m, l) => l[1].slice(0, 6) > m ? l[1].slice(0, 6) : m, '');
    if (maxM && maxM !== state.cur.month && maxM > (state.cur.month || '')) resetCur(state, maxM);
    const M = state.cur.month; const lines = L.filter(l => l[1].slice(0, 6) === M).sort((a, b) => (a[1] + a[0] + a[3]).localeCompare(b[1] + b[0] + b[3]));
    // mốc lũy kế theo ngày giao
    const days = [...new Set(lines.map(l => l[1]))].sort(); const snaps = {};
    const agg = {}, seg = {}, segB = {}, outN = {}, segO = {}, segBO = {}, outBO = {};
    const add = (m, k, v) => { m[k] = (m[k] || 0) + v; }; const addS = (m, k, o) => { (m[k] = m[k] || new Set()).add(o); };
    let i = 0;
    days.forEach(d => {
      for (; i < lines.length && lines[i][1] === d; i++) { const [c, , o, , , , , , sc, q, b] = lines[i]; const sg = (outlets[o] || [])[2] || 'Khác';
        add(agg, c + '|' + sc, q); add(seg, c + '|' + sg, q); add(segB, c + '|' + sg + '|' + b, q);
        if (q > 0) { addS(outN, c, o); addS(segO, c + '|' + sg, o); addS(segBO, c + '|' + sg + '|' + b, o); addS(outBO, c + '|' + b, o); } }
      snaps[d] = {
        rows: Object.entries(agg).map(([k, v]) => { const [c, sc] = k.split('|'); return [c, sc, v]; }),
        seg: Object.entries(seg).map(([k, v]) => { const [c, s2] = k.split('|'); return [c, s2, (segO[k] || new Set()).size, v]; }),
        out: Object.entries(outN).map(([c, st]) => [c, st.size]),
        segB: Object.entries(segB).map(([k, v]) => { const [c, s2, b] = k.split('|'); return [c, s2, b, (segBO[k] || new Set()).size, v]; }),
        outB: Object.entries(outBO).map(([k, st]) => { const [c, b] = k.split('|'); return [c, b, st.size]; }),
        at: now };
    });
    // chỉ mốc cuối giữ dữ liệu độ phủ outlet (seg/out); các mốc trước chỉ cần số lũy kế để vẽ xu hướng
    days.slice(0, -1).forEach(d => { snaps[d] = { rows: snaps[d].rows, at: now }; });
    state.cur.so = snaps;
    const used = new Set(lines.map(l => l[2]));
    state.cur.sod = { outlets: Object.fromEntries(Object.entries(outlets).filter(([o]) => used.has(o))), lines: lines.map(l => l.slice(0, 10)) };
    msg.note = days.length ? `Ngày giao ${fmtDate(days[0])} → ${fmtDate(days[days.length - 1])} · ${new Set(lines.map(l => l[3])).size} đơn` : 'Không có dòng thuộc tháng hiện hành';
    if (skip) msg.note += ` · bỏ qua ${skip} dòng của NPP ngoài HCM Zone 2`;
    }
  }

  if (p.kind === 'outl') {
    // Outlet Allocation (sheet Detail): bỏ qua các dòng tổng đầu file, chỉ lấy danh sách outlet để tính L3M và tỷ lệ phân bổ
    const known = new Set(Object.keys(state.npps)); let skip = 0; const list = [];
    p.rows.forEach(r => {
      const o = cleanStr(g(r, 'OutletID')); if (!o) return;
      const c = nppCode(g(r, 'Supplier Name')); if (!c) return;
      if (known.size && !known.has(c)) { skip++; return; }
      const prog = has('is Program') && num(g(r, 'is Program')) === 1 ? 1 : 0;
      list.push([c, o, cleanStr(has('Outlet Name') ? g(r, 'Outlet Name') : ''), cleanStr(has('Segment') ? g(r, 'Segment') : '') || 'Khác', cleanStr(has('Tier') ? g(r, 'Tier') : ''), prog, num(g(r, 'HS2 (L3M)')), num(g(r, 'TS25 (L3M)')), num(g(r, 'Other SKU (L3M)'))]);
    });
    state.cur.outl = list;
    msg.note = `${list.length} outlet` + (skip ? ` · bỏ qua ${skip} outlet ngoài HCM Zone 2` : '');
  }

  if (p.kind === 'aso') {
    // Danh sách outlet Active ASO, cập nhật 1 lần đầu tháng (tháng lấy từ "Calendar_Month is YYYYMM" trong phần filter)
    const m = String(p.pre || '').match(/Calendar_Month\s*is\s*(\d{6})/i);
    const month = m ? m[1] : state.cur.month;
    const known = new Set(Object.keys(state.npps)); let skip = 0; const seen = new Set(); const list = []; const names = {}; const addrs = {};
    const addrCol = ['Outlet_Address', 'OutletAddress', 'Address', 'Địa chỉ'].find(h => has(h));
    p.rows.forEach(r => { const c = nppCode(g(r, 'Distributor_Name')); const o = cleanStr(g(r, 'OutletID')).replace(/\.0+$/, ''); if (!c || !o) return;
      if (known.size && !known.has(c)) { skip++; return; } if (seen.has(c + '|' + o)) return; seen.add(c + '|' + o);
      list.push([c, o, cleanStr(g(r, 'Outlet_Type')) || 'Khác']); if (has('OutletName')) names[o] = cleanStr(g(r, 'OutletName'));
      if (addrCol) { const a = cleanStr(g(r, addrCol)); if (a) addrs[o] = a; } });
    state.cur.aso = { month, list }; state.cur.asoNames = names; state.cur.asoAddr = addrs;
    msg.note = `Tháng ${fmtMonth(month)} · ${list.length} outlet` + (skip ? ` · bỏ qua ${skip} dòng NPP ngoài HCM Zone 2` : '') + (month !== state.cur.month ? ` · khác tháng hiện hành ${fmtMonth(state.cur.month)}` : '');
  }

  if (p.kind === 'stock') {
    // Tồn kho đầu ngày (CurrentDate trong phần filter, mặc định ngày 01 tháng hiện hành) theo NPP × SKU, kèm Sale In / Sale Out bình quân ngày
    const m = String(p.pre || '').match(/CurrentDate\s*is\s*(\d{8})/i);
    const date = m ? m[1] : (state.cur.month ? state.cur.month + '01' : '');
    const col = ['Sum of Stock', 'Stock'].find(has);
    const pick = re => Object.keys(p.idx).find(h => re.test(h));
    const cDso = pick(/daily sales out/i), cDsi = pick(/daily sales in/i);
    const agg = {};
    p.rows.forEach(r => { const c = nppCode(g(r, 'Alpha_Name')); const sc = cleanStr(g(r, 'ShortCode')); if (!c || !sc) return;
      if (has('Area_Name') && state.npps[c] && !state.npps[c].area) state.npps[c].area = cleanStr(g(r, 'Area_Name'));
      const k = c + '|' + sc; const o = agg[k] || (agg[k] = [c, sc, 0, 0, 0]);
      o[2] += num(g(r, col)); o[3] += cDso ? num(g(r, cDso)) : 0; o[4] += cDsi ? num(g(r, cDsi)) : 0; });
    if (date && state.cur.month && date.slice(0, 6) !== state.cur.month) msg.note = `Ngày tồn ${fmtDate(date)} khác tháng hiện hành ${fmtMonth(state.cur.month)}`;
    // Lưu tồn theo từng ngày (tab Tồn kho). Tồn dùng để ước tính tồn hiện tại giữ ở ngày sớm nhất của tháng (thường là ngày 01).
    const snap = { date, rows: Object.values(agg) };
    const H = state.cur.stockH = state.cur.stockH || {};
    if (!Object.keys(H).length && state.cur.stock && /^\d{8}$/.test(state.cur.stock.date || '') && state.cur.stock.date.slice(0, 6) === state.cur.month) H[state.cur.stock.date] = state.cur.stock.rows || [];
    if (date && (!state.cur.month || date.slice(0, 6) === state.cur.month)) H[date] = snap.rows;
    const first = Object.keys(H).sort()[0];
    state.cur.stock = first ? { date: first, rows: H[first] } : snap;
    msg.note = (msg.note ? msg.note + ' · ' : '') + `Tồn đầu ngày ${fmtDate(date)} · ${Object.keys(agg).length} dòng NPP × SKU · đã có ${Object.keys(H).length} ngày tồn trong tháng`;
  }

  if (p.kind === 'ref') {
    // Bảng tham chiếu: mỗi NPP 1 dòng gồm Ontop HL Group AA, Ontop HL Group BB, HL của 1 xe. Thay toàn bộ bảng cũ.
    const find = re => Object.keys(p.idx).find(h => re.test(h.toLowerCase().replace(/\s+/g, ' ')));
    const cAA = find(/ontop.*aa/), cBB = find(/ontop.*bb/), cX = find(/hl (của|trên) 1 xe|hl\/xe/);
    const rows = [];
    p.rows.forEach(r => { const c = nppCode(g(r, 'NPP')); if (!c) return;
      rows.push([c, cAA ? num(g(r, cAA)) : 0, cBB ? num(g(r, cBB)) : 0, cX ? num(g(r, cX)) : 0]); });
    // Ontop là số theo tháng: gắn tháng hiện hành, sang tháng mới Ontop cũ tự hết hiệu lực
    const rm = (state.cur && state.cur.month) || null;
    state.ref = { rows, at: now, month: rm };
    msg.note = rows.length + ' NPP' + (rm ? ' · Ontop tháng ' + rm.slice(4) + '/' + rm.slice(0, 4) : '');
  }

  state.updatedAt[p.kind] = now;
  return msg;
}

/* Ngày dạng 'YYYY-MM-DD…', 'DD/MM/YYYY', số serial Excel hoặc YYYYMMDD -> 'YYYYMMDD' */
function dateKey(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { if (v > 19000000) return String(Math.round(v)); const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5); return d.toISOString().slice(0, 10).replace(/-/g, ''); }
  const s = String(v).trim(); let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + m[2] + m[3];
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (m) return m[3] + m[2].padStart(2, '0') + m[1].padStart(2, '0');
  return /^\d{8}$/.test(s) ? s : null;
}
function fmtMonth(m) { return m ? m.slice(4, 6) + '/' + m.slice(0, 4) : '—'; }
function fmtDate(d) { return d ? d.slice(6, 8) + '/' + d.slice(4, 6) : '—'; }
function todayKey() {
  const t = new Date(Date.now() + 7 * 3600e3); // Asia/Saigon
  return t.toISOString().slice(0, 10).replace(/-/g, '');
}

if (typeof module !== 'undefined') module.exports = { KINDS, KIND_ORDER, detect, applyParsed, emptyState, fmtMonth, fmtDate };
