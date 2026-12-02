/**
 * Deleting questions (Bank Soal) and pakets (Paket Tryout) in two steps:
 * 1. Tick `hapus` on the row (View Soal / Atur Paket Tryout buttons, or the checkbox
 *    itself). The buttons check right away whether tryout history uses it.
 * 2. Kirim ke aplikasi deletes the ticked rows that no tryout used, from the app first
 *    and then from the sheet. Used rows stay (results and reviews read them) and are
 *    reported, without blocking the rest of the send.
 */
const DELETE_TABLES = {
  t_bank_soal: { key: "id", label: "Soal" },
  t_blueprint_ujian: { key: "id_jenis", label: "Paket" },
};

/** Ticks or clears `hapus` on one row. Ticking refuses a question/paket used in tryout history. */
function setDeleteFlag_(table, id, on) {
  const t = DELETE_TABLES[table];
  id = String(id || "").trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getTab_(ss, table);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map((h) => String(h).trim());
  let col = headers.indexOf("hapus");
  if (col === -1) {
    // Setup adds the column; a sheet that has not run it yet gets it here.
    col = headers.length;
    if (col + 1 > sh.getMaxColumns()) sh.insertColumnAfter(sh.getMaxColumns());
    sh.getRange(1, col + 1).setValue("hapus");
  }
  const keys = sh.getRange(2, headers.indexOf(t.key) + 1, Math.max(lastDataRow_(sh) - 1, 1), 1).getValues();
  const i = keys.findIndex((r) => String(r[0]).trim() === id);
  if (i === -1) throw new Error(`${t.label} ${id} tidak ditemukan.`);
  if (on) {
    let used;
    try {
      used = usedInHistory_(table, [id]).length > 0;
    } catch (e) {
      throw new Error("Tidak bisa mengecek aplikasi. Coba lagi nanti.");
    }
    if (used) {
      throw new Error(
        table === "t_bank_soal"
          ? "Soal ini sudah dipakai di riwayat tryout pengguna, jadi tidak bisa dihapus. Arsipkan saja."
          : "Paket ini sudah dipakai di riwayat tryout pengguna, jadi tidak bisa dihapus. Cukup nonaktifkan."
      );
    }
  }
  sh.getRange(i + 2, col + 1).setValue(!!on);
  changeLogSheet_(ss).appendRow([new Date(), table, JSON.stringify({ [t.key]: id }), on ? "ditandai hapus" : "batal hapus", "", ""]);
  return { id: id, hapus: !!on };
}

/** View Soal: tick (or with undo, clear) `hapus` on a question. */
function deleteQuestion(id, undo) {
  return setDeleteFlag_("t_bank_soal", id, !undo);
}

/** Atur Paket Tryout: tick (or with undo, clear) `hapus` on a paket. */
function deleteExam(id, undo) {
  return setDeleteFlag_("t_blueprint_ujian", id, !undo);
}

/** For the Kirim preview: which ticked rows can go and which tryout history keeps. */
function splitFlagged_(table, flagged) {
  const ids = (flagged || []).map((f) => f.key);
  if (!ids.length) return { free: [], used: [] };
  const used = usedInHistory_(table, ids).map(String);
  return { free: ids.filter((id) => used.indexOf(id) === -1), used: used };
}

/** Kirim step 1: delete the unused ticked rows from the app. Returns the ids deleted there. */
function deleteFlaggedFromApp_(table, ids) {
  if (!ids.length) return [];
  const res = deleteUnusedFromApp_(table, ids);
  // A question that never reached the app is not "deleted" there, but may still go from the sheet.
  return ids.filter((id) => (res.used || []).map(String).indexOf(id) === -1);
}

/** Kirim step 3 (after the tab was sent): remove those rows from the sheet, and log them. */
function removeFlaggedRows_(table, ids) {
  if (!ids.length) return 0;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const t = DELETE_TABLES[table];
  const sh = getTab_(ss, table);
  const log = changeLogSheet_(ss);
  if (table === "t_blueprint_ujian") {
    // Same rewrite as the old delete: no row deletes, so formula ranges never shrink.
    ids.forEach((id) => {
      const rules = dropRowsById_(getTab_(ss, "rule_komposisi__t_blueprint_ujian"), id, []);
      dropRowsById_(sh, id, ["rule_komposisi"]);
      log.appendRow([new Date(), table, JSON.stringify({ id_jenis: id }), "paket dihapus", "", `${rules} bagian soal ikut dihapus`]);
    });
    return ids.length;
  }
  const keyCol = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String).indexOf(t.key) + 1;
  const keys = sh.getRange(2, keyCol, Math.max(lastDataRow_(sh) - 1, 1), 1).getValues().map((r) => String(r[0]).trim());
  const rows = [];
  keys.forEach((k, i) => { if (ids.indexOf(k) !== -1) rows.push(i + 2); });
  rows.sort((a, b) => b - a).forEach((r) => sh.deleteRow(r));
  ids.forEach((id) => log.appendRow([new Date(), table, JSON.stringify({ id: id }), "soal dihapus", "", ""]));
  return rows.length;
}
