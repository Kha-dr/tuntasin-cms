/**
 * Menu: TuntasIn -> Kirim ke aplikasi. One button for every tab the
 * app reads: shows what changed per tab, sends only those, then checks that
 * the app matches the sheet. The manual sync sidebar stays for imports.
 */

const PUBLISH_TABLES = [
  { id: "t_bank_soal", label: "Bank Soal", inApp: "langsung" },
  { id: "t_blueprint_ujian", label: "Paket Tryout (dengan Bagian Soal Paket)", inApp: "paling lama 1 jam" },
  { id: "t_paket_ujian", label: "Harga Paket", inApp: "paling lama 1 jam (checkout langsung)" },
  { id: "t_promo", label: "Kode Promo", inApp: "langsung" },
  { id: "t_referral_config", label: "Aturan Referral", inApp: "langsung" },
  { id: "t_blogs", label: "Blog", inApp: "paling lama 7 hari untuk yang sudah login" },
  { id: "t_sla", label: "Janji Layanan", inApp: "paling lama 1 jam" },
];

function showPublishDialog() {
  // The tab the person is on, if it is one the app reads (Bagian Soal Paket goes with Paket Tryout).
  const key = tabKey_(SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getName());
  const id = key === "rule_komposisi__t_blueprint_ujian" ? "t_blueprint_ujian" : key;
  const t = PUBLISH_TABLES.find((x) => x.id === id);
  const tpl = HtmlService.createTemplateFromFile("publishDialog");
  tpl.active = jsonForHtml_(t ? { id: t.id, label: t.label } : null);
  SpreadsheetApp.getUi().showModalDialog(tpl.evaluate().setWidth(600).setHeight(560), "Kirim ke aplikasi");
}

/** One row per tab: what would change, or why it can't be sent. ids = which tabs (all when empty). */
function getPublishPreview(ids) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const wanted = Array.isArray(ids) && ids.length ? ids : PUBLISH_TABLES.map((t) => t.id);
  return PUBLISH_TABLES.filter((t) => wanted.indexOf(t.id) !== -1 && getTab_(ss, TABLE_TO_SHEET_MAP[t.id])).map((t) => {
    try {
      const data = getSheetDataForExport(t.id);
      return summarize_(t, data);
    } catch (e) {
      return { id: t.id, label: t.label, error: friendlyError_(e) };
    }
  });
}

function summarize_(t, data) {
  const d = data.diff || { added: 0, changed: 0, unchanged: 0, onlyInD1: 0 };
  const upsert = t.id === "t_bank_soal";
  const out = { id: t.id, label: t.label, inApp: t.inApp, added: d.added, changed: d.changed, unchanged: d.unchanged };
  if (!data.rows.length) out.blocked = "Tab kosong, tidak dikirim.";
  else if (!upsert && data.hiddenRows) out.blocked = `${data.hiddenRows} baris tersembunyi oleh filter. Hapus filter dulu.`;
  out.deleted = upsert ? 0 : d.onlyInD1;
  if (data.keylessRows) out.note = `${data.keylessRows} baris tanpa ${data.headers[0]} tidak dikirim. Isi kolom ${data.headers[0]} kalau baris itu memang dipakai.`;
  out.changes = !out.blocked && (d.added + d.changed + out.deleted > 0);
  return out;
}

function friendlyError_(e) {
  const m = String(e && e.message);
  if (m === "NOT_CONFIGURED" || m.indexOf("AUTH_FAILED") === 0) return "Belum tersambung ke database. Hubungi pemilik sheet.";
  return m;
}

/** Sends the given tabs, re-checks them, and logs one line per tab. */
function publishChanges(ids) {
  const allowed = PUBLISH_TABLES.map((t) => t.id);
  (ids || []).forEach((id) => {
    if (allowed.indexOf(id) === -1) throw new Error(`Tab tidak dikenal: ${id}`);
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const results = ids.map((id) => {
      const t = PUBLISH_TABLES.find((x) => x.id === id);
      try {
        const data = getSheetDataForExport(id);
        const s = summarize_(t, data);
        if (s.blocked) return { id: id, label: t.label, ok: false, text: s.blocked };
        sendTable_(id, data, "dari menu Kirim ke aplikasi");
        const after = getSheetDataForExport(id).diff;
        const synced = !after.added && !after.changed && (id === "t_bank_soal" || !after.onlyInD1);
        return { id: id, label: t.label, ok: synced, text: synced ? `Terkirim. Tampil di aplikasi: ${t.inApp}.` : "Terkirim, tapi aplikasi masih berbeda dari sheet. Coba lagi atau hubungi developer." };
      } catch (e) {
        return { id: id, label: t.label, ok: false, text: friendlyError_(e) };
      }
    });
    return results;
  } finally {
    lock.releaseLock();
  }
}

/** Writes one tab to D1 like the sidebar does, and logs it. Caller checks guards. */
function sendTable_(table, data, who) {
  // Questions go in chunks (insert = upsert, never deletes); other tables are
  // replaced in one D1 batch, so a failure leaves the old table untouched.
  const upsert = table === "t_bank_soal";
  const size = upsert ? EXPORT_CHUNK_SIZE : data.rows.length;
  for (let i = 0; i < data.rows.length; i += size) {
    exportToD1(upsert ? "insert" : "replace", table, data.headers, data.rows.slice(i, i + size), i === 0);
  }
  const d = data.diff || {};
  const log = changeLogSheet_(SpreadsheetApp.getActiveSpreadsheet());
  log.appendRow([new Date(), table, "-", "export", "", `${data.rows.length} baris dikirim ke aplikasi ${who} (${d.added || 0} baru, ${d.changed || 0} berubah${!upsert && d.onlyInD1 ? `, ${d.onlyInD1} dihapus` : ""})`]);
}
