/**
 * Questions (t_bank_soal): one window to review, find, preview, approve,
 * retire and restore questions, plus the add/edit form. Every change is
 * logged in log_perubahan.
 *
 * States: draft = status_aktif 0 and row visible (waiting for review),
 * aktif = status_aktif 1, pensiun (shown as "Arsip") = status_aktif 0 and row hidden.
 */

const SOAL_SHEET = "t_bank_soal";
const REVIEW_FIELDS = [
  "id", "kategori", "kesulitan", "soal",
  "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e",
  "kunci_jawaban", "penjelasan_jawaban",
  "alasan_a", "alasan_b", "alasan_c", "alasan_d", "alasan_e",
];
const EDIT_FIELDS = REVIEW_FIELDS.filter((f) => f !== "id");
const REQUIRED_FIELDS = ["kategori", "kesulitan", "soal", "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e", "kunci_jawaban", "penjelasan_jawaban"];

/** Opens the question window. opts: { filter: draft|aktif|pensiun|semua, focusId }. */
function showQuestionBrowser(opts) {
  const t = HtmlService.createTemplateFromFile("reviewDialog");
  t.opts = jsonForHtml_(opts || {});
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(1100).setHeight(720), "Soal");
}

function showReviewDialog() {
  showQuestionBrowser({ filter: "draft" });
}

function showQuestionSearch() {
  showQuestionBrowser({ filter: "auto" });
}

/** From the panel: the question on a given row of t_bank_soal. */
function previewQuestionAtRow(row) {
  const sheet = getTab_(SpreadsheetApp.getActiveSpreadsheet(), SOAL_SHEET);
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const id = sheet.getRange(row, headers.indexOf("id") + 1).getValue();
  showQuestionBrowser({ filter: "semua", focusId: id });
}

function soalState_(status, hidden) {
  if (String(status).trim() === "1") return "aktif";
  return hidden ? "pensiun" : "draft";
}

/** Every question with its state, plus rules for GRADASI scoring. */
function getQuestions() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getTab_(ss, SOAL_SHEET);
  const last = lastDataRow_(sheet);
  if (last < 2) return { questions: [], rules: reviewRules_(ss) };
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const col = (h) => headers.indexOf(h);
  const hidden = hiddenRows_(sheet, last);
  const questions = [];
  values.slice(1).forEach((r, i) => {
    if (String(r[col("id")]).trim() === "") return;
    const q = { _row: i + 2, state: soalState_(r[col("status_aktif")], hidden[i + 1]) };
    REVIEW_FIELDS.forEach((f) => {
      const v = col(f) === -1 ? "" : r[col(f)];
      q[f] = v instanceof Date ? v.toISOString() : v;
    });
    questions.push(q);
  });
  return { questions: questions, rules: reviewRules_(ss) };
}

function reviewRules_(ss) {
  const ruleSheet = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
  const ruleLast = lastDataRow_(ruleSheet);
  const ruleValues = ruleLast > 1 ? ruleSheet.getRange(1, 1, ruleLast, ruleSheet.getLastColumn()).getValues() : [[]];
  const rh = ruleValues[0].map(String);
  // Paket names, so the question window can say where a question can appear.
  const names = {};
  readTable_(getTab_(ss, "t_blueprint_ujian")).rows.forEach((b) => {
    names[String(b.id_jenis).trim()] = { nama: String(b.nama_ujian).trim() || String(b.id_jenis).trim(), aktif: String(b.status_aktif).trim() === "1" };
  });
  return ruleValues.slice(1).map((r) => {
    const id = String(r[rh.indexOf("id_jenis")]).trim();
    return {
      id_jenis: id,
      paket: names[id] ? names[id].nama : "",
      paket_aktif: names[id] ? names[id].aktif : false,
      kategori: String(r[rh.indexOf("kategori")]).trim(),
      skoring: String(r[rh.indexOf("skoring")]).trim(),
    };
  });
}

/**
 * Rows hidden by hand (right-click -> Hide row, or Arsipkan) mark retired
 * questions. Filter views and basic filters do not count. One API call instead
 * of isRowHiddenByUser per row. Returns flags indexed by row - 1.
 */
function hiddenRows_(sheet, last) {
  const res = Sheets.Spreadsheets.get(SpreadsheetApp.getActiveSpreadsheet().getId(), {
    ranges: [`'${sheet.getName()}'!A1:A${last}`],
    fields: "sheets(data(rowMetadata(hiddenByUser)))",
  });
  const meta = res.sheets[0].data[0].rowMetadata || [];
  return meta.map((m) => !!(m && m.hiddenByUser));
}

/** Sets status_aktif = 1 for the given ids. Returns the ids actually changed. */
function approveQuestions(ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = getTab_(ss, SOAL_SHEET);
    const last = lastDataRow_(sheet);
    const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
    const headers = values[0].map(String);
    const idCol = headers.indexOf("id");
    const statusCol = headers.indexOf("status_aktif");
    const wanted = new Set(ids.map((x) => String(x).trim()));
    const missing = [];
    for (let r = 1; r < values.length; r++) {
      if (!wanted.has(String(values[r][idCol]).trim())) continue;
      const empty = REQUIRED_FIELDS.filter((h) => headers.indexOf(h) !== -1 && String(values[r][headers.indexOf(h)]).trim() === "");
      if (empty.length) missing.push(`soal ${values[r][idCol]}: ${empty.join(", ")} kosong`);
    }
    if (missing.length) throw new Error(`Belum bisa disetujui. ${missing.join("; ")}.`);
    assertQuestionStatusChangeSafe_(ss, Array.from(wanted), 1, "Belum bisa menyetujui soal");
    const now = new Date();
    const logRows = [];
    const done = [];
    for (let r = 1; r < values.length; r++) {
      const id = String(values[r][idCol]).trim();
      if (!wanted.has(id) || String(values[r][statusCol]).trim() === "1") continue;
      sheet.getRange(r + 1, statusCol + 1).setValue(1);
      logRows.push([now, SOAL_SHEET, JSON.stringify({ id: values[r][idCol] }), "status_aktif", String(values[r][statusCol]), "1 (disetujui)"]);
      done.push(id);
    }
    if (logRows.length) {
      const log = changeLogSheet_(ss);
      log.getRange(log.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
    }
    SpreadsheetApp.flush();
    return done;
  } finally {
    lock.releaseLock();
  }
}

function retireQuestionIds(ids) {
  return withLock_(() => retireQuestions_(idList_(ids), "diarsipkan"));
}

/** Retired -> active: status 1 and the row shown again. */
function restoreQuestionIds(ids) {
  return withLock_(() => {
    const list = idList_(ids);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    assertQuestionStatusChangeSafe_(ss, list, 1, "Belum bisa mengaktifkan lagi soal");
    const done = setStatus_(SOAL_SHEET, "id", list, 1, "diaktifkan lagi", false);
    const sheet = getTab_(ss, SOAL_SHEET);
    const last = lastDataRow_(sheet);
    const ids2 = sheet.getRange(1, 1, last, 1).getValues().map((r) => String(r[0]).trim());
    list.forEach((id) => {
      const i = ids2.indexOf(id);
      if (i > 0) sheet.showRows(i + 1);
    });
    return done;
  });
}

// ---------- add / edit form

/** Opens the edit form for one question. */
function showQuestionForm(id) {
  const t = HtmlService.createTemplateFromFile("questionForm");
  t.id = jsonForHtml_(id === undefined ? null : id);
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(900).setHeight(720), `Edit soal ${id}`);
}

/** Form data: the question (or blanks) and the kategori suggestions. */
function getQuestionForm(id) {
  const data = getQuestions();
  const cats = {};
  data.questions.forEach((q) => {
    const parts = String(q.kategori).split("/");
    for (let i = 1; i <= parts.length; i++) cats[parts.slice(0, i).join("/")] = true;
  });
  data.rules.forEach((r) => { if (r.kategori) cats[r.kategori] = true; });
  const q = id === null ? null : data.questions.find((x) => String(x.id) === String(id));
  if (id !== null && !q) throw new Error(`Soal ${id} tidak ditemukan.`);
  return { question: q, categories: Object.keys(cats).filter(Boolean).sort(), rules: data.rules };
}

function checkQuestion_(q) {
  const s = (v) => String(v === null || v === undefined ? "" : v).trim();
  const errors = [];
  REQUIRED_FIELDS.forEach((f) => { if (!s(q[f])) errors.push(`${f} kosong`); });
  const k = Number(q.kesulitan);
  if (s(q.kesulitan) && (!(k >= 1 && k <= 10) || Math.round(k) !== k)) errors.push("kesulitan harus bilangan bulat 1-10");
  const key = s(q.kunci_jawaban).toUpperCase().replace(/\s/g, "");
  const parts = key.split(",");
  const single = /^[A-E]$/.test(key);
  const ranked = parts.length === 5 && parts.every((p) => /^[A-E]$/.test(p)) && new Set(parts).size === 5;
  if (key && !single && !ranked) errors.push("kunci_jawaban harus satu huruf A-E, atau 5 huruf urut skor seperti B,A,E,C,D");
  const opts = ["a", "b", "c", "d", "e"].map((l) => s(q[`opsi_${l}`]).toLowerCase());
  if (opts.some((o, i) => o && opts.indexOf(o) !== i)) errors.push("ada dua pilihan jawaban yang sama");
  if (errors.length) throw new Error(`Belum bisa disimpan: ${errors.join("; ")}.`);
  return key;
}

/** Saves the edit form. Returns the id. */
function saveQuestion(q) {
  const key = checkQuestion_(q);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = getTab_(ss, SOAL_SHEET);
    const last = lastDataRow_(sheet);
    const width = sheet.getLastColumn();
    const headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
    const value = (f) => (f === "kunci_jawaban" ? key : f === "kesulitan" ? Number(q.kesulitan) : String(q[f] === undefined ? "" : q[f]));
    const log = changeLogSheet_(ss);
    const now = new Date();

    if (q.id === null || q.id === undefined || q.id === "") throw new Error("Soal baru ditambahkan lewat AI agent.");
    const ids = sheet.getRange(1, headers.indexOf("id") + 1, last, 1).getValues().map((r) => String(r[0]).trim());
    const r = ids.indexOf(String(q.id).trim());
    if (r < 1) throw new Error(`Soal ${q.id} tidak ditemukan.`);
    const current = sheet.getRange(r + 1, 1, 1, width).getValues()[0];
    const statusCol = headers.indexOf("status_aktif");
    const katCol = headers.indexOf("kategori");
    const kesCol = headers.indexOf("kesulitan");
    const newKat = String(q.kategori === undefined ? "" : q.kategori).trim();
    const newKes = Number(q.kesulitan);
    if (
      statusCol !== -1 &&
      isTruthyFlag_(current[statusCol]) &&
      ((katCol !== -1 && String(current[katCol]).trim() !== newKat) ||
        (kesCol !== -1 && Number(current[kesCol]) !== newKes))
    ) {
      assertQuestionEditSafe_(ss, String(q.id).trim(), { kategori: newKat, kesulitan: newKes });
    }
    const logRows = [];
    EDIT_FIELDS.forEach((f) => {
      const c = headers.indexOf(f);
      if (c === -1) return;
      const after = value(f);
      if (String(current[c]).trim() === String(after).trim()) return;
      sheet.getRange(r + 1, c + 1).setValue(after);
      logRows.push([now, SOAL_SHEET, JSON.stringify({ id: q.id }), f, String(current[c]), String(after)]);
    });
    if (logRows.length) log.getRange(log.getLastRow() + 1, 1, logRows.length, 6).setValues(logRows);
    SpreadsheetApp.flush();
    return q.id;
  } finally {
    lock.releaseLock();
  }
}

/** Is this question already in the app's database? Then past tryouts point to it. */
function questionInApp_(id) {
  for (let offset = 0; ; ) {
    const res = importFromD1("t_bank_soal", offset, 500);
    const batch = (res && res.result) || [];
    if (batch.some((q) => String(q.id).trim() === id)) return true;
    offset += batch.length;
    if (!batch.length || offset >= (res.total || 0)) return false;
  }
}

/** Deletes an inactive question that never reached the app. Its id is never reused. */
function deleteQuestion(id) {
  id = String(id || "").trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getTab_(ss, SOAL_SHEET);
  const last = lastDataRow_(sheet);
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const r = values.findIndex((row, i) => i > 0 && String(row[headers.indexOf("id")]).trim() === id);
  if (r < 1) throw new Error(`Soal ${id} tidak ditemukan.`);
  if (String(values[r][headers.indexOf("status_aktif")]).trim() === "1") throw new Error("Soal masih aktif. Arsipkan saja.");
  let inApp;
  try {
    inApp = questionInApp_(id);
  } catch (e) {
    throw new Error("Tidak bisa mengecek aplikasi, jadi soal tidak dihapus. Coba lagi nanti.");
  }
  if (inApp) throw new Error("Soal ini sudah ada di aplikasi: riwayat tryout pengguna memakai nomornya. Arsipkan saja.");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    sheet.deleteRow(r + 1);
    changeLogSheet_(ss).appendRow([new Date(), SOAL_SHEET, JSON.stringify({ id: id }), "soal dihapus", String(values[r][headers.indexOf("kategori")]), ""]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return id;
}
