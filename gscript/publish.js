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
  { id: "t_archetype_rules", label: "Aturan Profil Performa", inApp: "paling lama 24 jam" },
  { id: "t_insight_rules", label: "Aturan Insight", inApp: "paling lama 24 jam" },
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

/**
 * The tab's export data plus its `hapus` ticks split by tryout history:
 * toDelete (unused, deleted on send) and flaggedUsed (kept; for Paket Tryout they stay
 * in the data so the replace does not drop them).
 */
function exportDataWithFlags_(table) {
  let data = getSheetDataForExport(table);
  if (!DELETE_TABLES[table] || !(data.flagged || []).length) return Object.assign(data, { toDelete: [], flaggedUsed: [] });
  const split = splitFlagged_(table, data.flagged);
  if (split.used.length) data = getSheetDataForExport(table, split.used);
  return Object.assign(data, { toDelete: split.free, flaggedUsed: split.used });
}

/** One row per tab: what would change, or why it can't be sent. ids = which tabs (all when empty). */
function getPublishPreview(ids) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const wanted = Array.isArray(ids) && ids.length ? ids : PUBLISH_TABLES.map((t) => t.id);
  const d1Cache = {};
  return PUBLISH_TABLES.filter((t) => wanted.indexOf(t.id) !== -1 && getTab_(ss, TABLE_TO_SHEET_MAP[t.id])).map((t) => {
    try {
      const data = exportDataWithFlags_(t.id);
      return summarize_(t, data, wanted, d1Cache);
    } catch (e) {
      return { id: t.id, label: t.label, error: friendlyError_(e) };
    }
  });
}

function summarize_(t, data, batchTables, d1Cache, skipStockCheck) {
  const d = data.diff || { added: 0, changed: 0, unchanged: 0, onlyInD1: 0 };
  const upsert = t.id === "t_bank_soal";
  const out = { id: t.id, label: t.label, inApp: t.inApp, added: d.added, changed: d.changed, unchanged: d.unchanged };
  if (!data.rows.length) out.blocked = "Tab kosong, tidak dikirim.";
  else if (!upsert && data.hiddenRows) out.blocked = `${data.hiddenRows} baris tersembunyi oleh filter. Hapus filter dulu.`;
  else if (!skipStockCheck) {
    const stockBlock = exportBlueprintBlockReason_(t.id, data, null, batchTables, d1Cache);
    if (stockBlock) out.blocked = stockBlock;
  }
  out.deleted = upsert ? 0 : d.onlyInD1;
  if (data.keylessRows) out.note = `${data.keylessRows} baris tanpa ${data.headers[0]} tidak dikirim. Isi kolom ${data.headers[0]} kalau baris itu memang dipakai.`;
  // Rows ticked `hapus`: what goes, and what tryout history keeps (a warning, not a block).
  const unit = t.id === "t_bank_soal" ? "soal" : "paket";
  const toDelete = data.toDelete || [];
  if (toDelete.length) {
    out.toDelete = toDelete;
    if (t.id === "t_blueprint_ujian") out.deleted = Math.max(0, out.deleted - toDelete.length);
    out.flagNote = `${toDelete.length} ${unit} ditandai hapus, akan dihapus dari aplikasi dan sheet: ${toDelete.join(", ")}.`;
  }
  if ((data.flaggedUsed || []).length) {
    out.flagWarn = `${data.flaggedUsed.length} ${unit} ditandai hapus tapi dipakai di riwayat tryout, tidak akan dihapus (hapus centang hapus-nya): ${data.flaggedUsed.join(", ")}.`;
  }
  out.changes = !out.blocked && (d.added + d.changed + out.deleted + toDelete.length > 0);
  // Bank Soal: the questions that would be sent, so the dialog can offer them one by one.
  if (upsert) out.pending = d.pending || [];
  if (t.id === "t_blueprint_ujian" && !out.blocked) out.warning = stockWarningText_(SpreadsheetApp.getActiveSpreadsheet());
  return out;
}

/** After a send, what still differs, in plain words (which rows, which columns). */
function stillDifferent_(d) {
  const parts = [];
  if (d.added) parts.push(`${d.added} baris belum masuk ke aplikasi`);
  if (d.changed) parts.push(`${d.changed} baris isinya berbeda`);
  if (d.onlyInD1 && d.key !== "id") parts.push(`${d.onlyInD1} baris hanya ada di aplikasi`);
  const rows = (d.changes || []).map((r) => {
    const cols = r.cols.map((c) => c.missingInApp
      ? `kolom ${c.col} tidak ada di aplikasi`
      : `kolom ${c.col}: sheet "${c.sheet}", aplikasi "${c.app}"`).join("; ");
    return `${d.key} ${r.key} (${cols})`;
  });
  return `Sudah dikirim, tapi aplikasi masih berbeda: ${parts.join(", ")}.` +
    (rows.length ? ` Contoh: ${rows.join(" · ")}.` : "") +
    " Klik Tanya AI di bawah untuk menyalin detailnya ke AI agent.";
}

function friendlyError_(e) {
  const m = String(e && e.message);
  if (m === "NOT_CONFIGURED" || m.indexOf("AUTH_FAILED") === 0) return "Belum tersambung ke database. Hubungi pemilik sheet.";
  return m;
}

/**
 * Sends the given tabs, re-checks them, and logs one line per tab. soalIds: send only these questions.
 * batchIds: every tab being sent in this round (the dialog sends one tab per call), so Bank Soal and
 * Paket Tryout are checked against each other's sheet version instead of the old one in the app.
 */
function publishChanges(ids, soalIds, batchIds) {
  const allowed = PUBLISH_TABLES.map((t) => t.id);
  (ids || []).forEach((id) => {
    if (allowed.indexOf(id) === -1) throw new Error(`Tab tidak dikenal: ${id}`);
  });
  const batch = Array.isArray(batchIds) && batchIds.length ? batchIds.filter((id) => allowed.indexOf(id) !== -1) : ids;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const d1Cache = {};
    const results = ids.map((id) => {
      const t = PUBLISH_TABLES.find((x) => x.id === id);
      try {
        let data = exportDataWithFlags_(id);
        const picked = id === "t_bank_soal" && Array.isArray(soalIds) && soalIds.length ? soalIds.map(String) : null;
        const s = summarize_(t, data, batch, d1Cache, Boolean(picked));
        if (s.blocked) return { id: id, label: t.label, ok: false, text: s.blocked };
        if (picked) {
          data = onlyRows_(data, picked);
          const stockBlock = exportBlueprintBlockReason_(id, data, picked, batch, d1Cache);
          if (stockBlock) return { id: id, label: t.label, ok: false, text: stockBlock };
        }
        // Ticked `hapus` rows: out of the app first, then the tab is sent, then out of the sheet.
        const toDelete = data.toDelete || [];
        deleteFlaggedFromApp_(id, toDelete);
        if (data.rows.length) sendTable_(id, data, picked ? `dari menu Kirim ke aplikasi (${picked.length} soal dipilih)` : "dari menu Kirim ke aplikasi", batch, d1Cache);
        removeFlaggedRows_(id, toDelete);
        delete d1Cache[id];
        const goneText = toDelete.length ? ` ${toDelete.length} ${id === "t_bank_soal" ? "soal" : "paket"} dihapus.` : "";
        const after = getSheetDataForExport(id).diff;
        // Only the picked questions have to match; unpicked ones are expected to differ.
        const left = picked ? (after.pending || []).filter((p) => picked.indexOf(p.key) !== -1) : null;
        const synced = picked ? left.length === 0 : !after.added && !after.changed && (id === "t_bank_soal" || !after.onlyInD1);
        const sentText = (picked ? `${picked.length} soal terkirim. Tampil di aplikasi: ${t.inApp}.` : `Terkirim. Tampil di aplikasi: ${t.inApp}.`) + goneText;
        return synced
          ? { id: id, label: t.label, ok: true, text: sentText }
          : { id: id, label: t.label, ok: false, text: stillDifferent_(picked ? Object.assign({}, after, { added: left.filter((p) => p.kind === "baru").length, changed: left.filter((p) => p.kind === "berubah").length, changes: (after.changes || []).filter((c) => picked.indexOf(c.key) !== -1) }) : after), detail: after };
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
function sendTable_(table, data, who, batchTables, d1Cache) {
  assertExportAllowed_(table, data, batchTables, d1Cache);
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
