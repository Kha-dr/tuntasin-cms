/**
 * Penjualan & Promo: one dialog for Harga Paket, Kode Promo and Aturan Referral.
 * Each row is shown as a plain-language description (describe.js) and edited
 * in a checked form. Writes go to the sheet only (Kirim ke aplikasi sends
 * them) and are logged in Log Perubahan. The AI cannot use this: these tabs
 * are human-only.
 */

const SALES_KINDS = {
  paket: { table: "t_paket_ujian", key: "id_paket" },
  promo: { table: "t_promo", key: "id" },
  referral: { table: "t_referral_config", key: "id" },
};

function showSalesDialog() {
  showSalesDialog_(null, null);
}

/** kind: paket | promo | referral; focus: the row's key value, or null. */
function showSalesDialog_(kind, focus) {
  const t = HtmlService.createTemplateFromFile("salesDialog");
  t.opts = jsonForHtml_({ kind: kind || "paket", focus: focus === undefined ? null : focus });
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(900).setHeight(640), "Penjualan & Promo");
}

/** From the panel: open on the selected row of a sales tab. */
function showSalesDialogAtRow(sheetKey, row) {
  const kind = Object.keys(SALES_KINDS).find((k) => SALES_KINDS[k].table === sheetKey) || "paket";
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), SALES_KINDS[kind].table);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const focus = row >= 2 ? String(sh.getRange(row, headers.indexOf(SALES_KINDS[kind].key) + 1).getValue()).trim() : null;
  showSalesDialog_(kind, focus || null);
}

function getSalesData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone();
  const out = {};
  Object.keys(SALES_KINDS).forEach((kind) => {
    const k = SALES_KINDS[kind];
    const sh = getTab_(ss, k.table);
    if (!sh) { out[kind] = []; return; }
    const last = lastDataRow_(sh);
    const values = last > 0 ? sh.getRange(1, 1, last, sh.getLastColumn()).getValues() : [[]];
    const headers = values[0].map(String);
    out[kind] = values.slice(1).map((r, i) => {
      const o = { _row: i + 2 };
      headers.forEach((h, c) => {
        const v = r[c];
        // Dates go to the form as local "yyyy-MM-ddTHH:mm" (datetime-local input).
        o[h] = v instanceof Date ? Utilities.formatDate(v, tz, "yyyy-MM-dd'T'HH:mm") : v === null ? "" : String(v).trim();
      });
      o._desc = describeRow_(k.table, (h) => (headers.indexOf(h) === -1 ? "" : r[headers.indexOf(h)] instanceof Date ? r[headers.indexOf(h)] : String(r[headers.indexOf(h)]).trim()), ss);
      return o;
    }).filter((o) => String(o[k.key]).trim() !== "");
  });
  return out;
}

const isWhole_ = (v) => /^\d+$/.test(String(v).trim());

function checkSales_(kind, row, all) {
  const s = (v) => String(v === null || v === undefined ? "" : v).trim();
  const e = [];
  const whole = (h, label, min) => {
    if (s(row[h]) === "") return;
    if (!isWhole_(row[h]) || Number(row[h]) < (min || 0)) e.push(`${label} harus angka bulat${min ? ` minimal ${min}` : ""}, tanpa titik.`);
  };
  if (kind === "paket") {
    if (!s(row.id_paket)) e.push("Kode paket kosong.");
    if (!s(row.nama_paket)) e.push("Nama paket kosong.");
    if (s(row.harga) === "") e.push("Harga kosong.");
    whole("harga", "Harga"); whole("kuota", "Kuota", 1); whole("jangka_waktu_hari", "Masa langganan (hari)"); whole("jangka_waktu_jam", "Masa langganan (jam)");
    if (!row._row && all.paket.some((p) => s(p.id_paket) === s(row.id_paket))) e.push(`Kode paket ${row.id_paket} sudah dipakai.`);
  }
  if (kind === "promo") {
    if (!s(row.kode_promo)) e.push("Kode promo kosong.");
    if (all.promo.some((p) => p._row !== row._row && s(p.kode_promo).toUpperCase() === s(row.kode_promo).toUpperCase())) e.push(`Kode ${s(row.kode_promo).toUpperCase()} sudah ada.`);
    const pkg = s(row.id_paket);
    if (pkg && pkg !== "*" && !all.paket.some((p) => s(p.id_paket) === pkg)) e.push(`Paket ${pkg} tidak ada di Harga Paket.`);
    if (s(row.persen_diskon) === "" && s(row.nominal_diskon) === "") e.push("Isi potongan persen atau Rupiah.");
    if (s(row.persen_diskon) !== "" && (!isWhole_(row.persen_diskon) || Number(row.persen_diskon) > 100)) e.push("Potongan persen harus angka 0-100.");
    whole("nominal_diskon", "Potongan Rupiah");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s(row.batas_waktu))) e.push("Isi tanggal dan jam berlaku.");
  }
  if (kind === "referral") {
    whole("persen_diskon", "Potongan persen"); whole("nominal_diskon", "Potongan Rupiah");
    if (s(row.persen_diskon) !== "" && Number(row.persen_diskon) > 100) e.push("Potongan persen maksimal 100.");
    whole("min_penggunaan", "Jumlah pemakaian", 1); whole("bonus_kuota", "Bonus kuota"); whole("bonus_hari", "Bonus hari");
    if (s(row.min_penggunaan) === "") e.push("Jumlah pemakaian sebelum bonus kosong.");
  }
  if (e.length) throw new Error(e.join("\n"));
}

/** Saves one row (new when row._row is empty). Returns the row's key value. */
function saveSalesRow(kind, row) {
  const k = SALES_KINDS[kind];
  if (!k) throw new Error(`Jenis tidak dikenal: ${kind}`);
  const all = getSalesData();
  checkSales_(kind, row, all);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const tz = ss.getSpreadsheetTimeZone();
    const sh = getTab_(ss, k.table);
    const width = sh.getLastColumn();
    const headers = sh.getRange(1, 1, 1, width).getValues()[0].map(String);
    const value = (h) => {
      const v = row[h] === undefined || row[h] === null ? "" : String(row[h]).trim();
      if (h === "batas_waktu") return Utilities.parseDate(v.replace("T", " ") + ":00", tz, "yyyy-MM-dd HH:mm:ss");
      if (h === "kode_promo") return v.toUpperCase();
      if (["status_aktif", "featured"].indexOf(h) !== -1) return v === "1" || v === "true" ? 1 : 0;
      return v !== "" && /^\d+$/.test(v) && h !== "id_paket" && h !== "kode_promo" ? Number(v) : v;
    };
    let r = Number(row._row) || 0;
    const isNew = !r;
    if (isNew) {
      r = lastDataRow_(sh) + 1;
      if (r > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 10);
      if (kind === "promo") {
        const ids = all.promo.map((p) => Number(p.id) || 0);
        row.id = String(Math.max(0, ...ids) + 1);
      }
    }
    const before = sh.getRange(r, 1, 1, width).getValues()[0];
    const log = changeLogSheet_(ss);
    const now = new Date();
    const logRows = [];
    headers.forEach((h, c) => {
      if (!(h in row) || h.charAt(0) === "_") return;
      if (!isNew && h === k.key) return; // keys stay: transactions and promos point to them
      const after = value(h);
      const same = before[c] instanceof Date && after instanceof Date ? before[c].getTime() === after.getTime() : String(before[c]).trim() === String(after).trim();
      if (same) return;
      sh.getRange(r, c + 1).setValue(after);
      if (after instanceof Date) sh.getRange(r, c + 1).setNumberFormat("yyyy-mm-dd hh:mm:ss");
      logRows.push([now, k.table, JSON.stringify({ [k.key]: row[k.key] }), h, String(before[c]), String(after)]);
    });
    if (logRows.length) log.getRange(log.getLastRow() + 1, 1, logRows.length, 6).setValues(logRows);
    SpreadsheetApp.flush();
    return String(row[k.key]);
  } finally {
    lock.releaseLock();
  }
}

/** Deletes a promo code or a sold package. Referral settings are a single row: switch it off instead. */
function deleteSalesRow(kind, key) {
  const k = SALES_KINDS[kind];
  if (!k || kind === "referral") throw new Error("Aturan referral tidak dihapus. Matikan lewat Program aktif.");
  key = String(key || "").trim();
  const all = getSalesData();
  const row = all[kind].find((r) => String(r[k.key]).trim() === key);
  if (!row) throw new Error("Baris tidak ditemukan.");
  if (kind === "paket") {
    if (String(row.status_aktif) === "1") throw new Error("Paket masih aktif. Hapus centang Paket aktif dan simpan dulu.");
    const used = all.promo.filter((p) => String(p.id_paket).trim() === key).map((p) => p.kode_promo);
    if (used.length) throw new Error(`Paket dipakai kode promo ${used.join(", ")}. Ubah atau hapus kodenya dulu.`);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    getTab_(ss, k.table).deleteRow(row._row);
    changeLogSheet_(ss).appendRow([new Date(), k.table, JSON.stringify({ [k.key]: key }), "dihapus", kind === "paket" ? row.nama_paket : row.kode_promo, ""]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return key;
}
