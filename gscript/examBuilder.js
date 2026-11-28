/**
 * Menu: TuntasIn -> Atur Paket Tryout. One form for an exam and its question
 * sections. It writes the same two tabs as before (t_blueprint_ujian and
 * rule_komposisi__t_blueprint_ujian), so the app and the AI are unchanged.
 */

const BLUEPRINT_SHEET = "t_blueprint_ujian";
// Suggested seconds per question (Time Bank). Not shown in the app yet, so the form does not ask for it.
const DEFAULT_BUDGET_DETIK = 20;
const RULE_SHEET = "rule_komposisi__t_blueprint_ujian";

function showExamDialog() {
  showExamDialog_(null);
}

/** focus: id_jenis to open, or null for the first exam. */
function showExamDialog_(focus) {
  const t = HtmlService.createTemplateFromFile("examDialog");
  t.focus = jsonForHtml_(focus || null);
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(900).setHeight(640), "Atur Paket Tryout");
}

function readTable_(sheet) {
  const last = lastDataRow_(sheet);
  if (last < 1) return { headers: [], rows: [] };
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const rows = values.slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    headers.forEach((h, c) => (o[h] = r[c] instanceof Date ? r[c].toISOString() : r[c]));
    return o;
  });
  return { headers: headers, rows: rows };
}

/** Exams with their sections, plus every question's kategori/kesulitan/status for live counts. */
function getExamBuilderData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const s = (v) => String(v === null || v === undefined ? "" : v).trim();
  const rules = readTable_(getTab_(ss, RULE_SHEET)).rows.filter((r) => s(r.id_jenis));
  const sectionsOf = (id) => rules.filter((x) => s(x.id_jenis) === id).map((x) => ({
    kategori: s(x.kategori), jumlah: Number(x.jumlah) || 0, kesulitan: s(x.kesulitan),
    budget_detik: Number(x.budget_detik) || 0, skoring: s(x.skoring),
  }));
  const exams = readTable_(getTab_(ss, BLUEPRINT_SHEET)).rows
    .filter((r) => s(r.id_jenis))
    .map((r) => ({
      id_jenis: s(r.id_jenis),
      nama_ujian: s(r.nama_ujian),
      durasi_menit: Math.round((Number(r.durasi_detik) || 0) / 60),
      status_aktif: s(r.status_aktif) === "1",
      deskripsi: s(r.deskripsi),
      featured: s(r.featured) === "1",
      subscriber_only: s(r.subscriber_only) === "1",
      free_trial: s(r.free_trial) === "1",
      sections: sectionsOf(s(r.id_jenis)),
    }));
  // [kategori, kesulitan, active] per question: small enough to send whole.
  const questions = readTable_(getTab_(ss, "t_bank_soal")).rows
    .filter((q) => s(q.id))
    .map((q) => [s(q.kategori), Number(q.kesulitan) || 0, s(q.status_aktif) === "1" ? 1 : 0, s(q.id),
      s(q.soal).replace(/<svg[\s\S]*?<\/svg>/gi, " [gambar] ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 120)]);
  // Rules whose exam row is missing: offered as "create this exam" with the sections prefilled.
  const orphanIds = Array.from(new Set(rules.map((r) => s(r.id_jenis)).filter((id) => !exams.some((e) => e.id_jenis === id))));
  const orphans = orphanIds.map((id) => ({ id_jenis: id, sections: sectionsOf(id) }));
  return { exams: exams, questions: questions, orphans: orphans };
}

// Same rules as cli/validate.mjs parseKesulitan (copied from the app's generateSession).
function parseKesulitan_(text) {
  const bands = [];
  const parts = String(text).split(",").map((p) => p.trim());
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+)%:(.+)$/);
    if (!m) return { error: `"${parts[i]}" bukan format N%:kondisi` };
    const c = m[2].trim();
    let test;
    if (/^<\d+$/.test(c)) { const n = Number(c.slice(1)); test = (k) => k < n; }
    else if (/^>\d+$/.test(c)) { const n = Number(c.slice(1)); test = (k) => k > n; }
    else if (/^\d+-\d+$/.test(c)) {
      const ab = c.split("-").map(Number);
      if (ab[0] > ab[1]) return { error: `"${c}": angka awal lebih besar dari akhir` };
      test = (k) => k >= ab[0] && k <= ab[1];
    } else if (/^\d+$/.test(c)) { const n = Number(c); test = (k) => k === n; }
    else return { error: `"${c}" harus <x, >x, a-b, atau x (tanpa >= atau <=)` };
    bands.push({ pct: Number(m[1]), test: test });
  }
  const total = bands.reduce((a, b) => a + b.pct, 0);
  if (total !== 100) return { error: `total persentase ${total}%, harus 100%` };
  return { bands: bands };
}

const SKORING_RE = /^(MUTLAK(:-?\d+:-?\d+)?|GRADASI(:\d+:\d+:\d+:\d+:\d+)?)$/;

/**
 * Sections that lack active questions, as messages ("SKD/TIU butuh 23 soal
 * aktif, baru ada 0"). Shared by the form and the AI's activate-exam, so both
 * refuse to switch on a paket that would give users a short tryout.
 */
function shortSections_(ss, sections) {
  const s = (v) => String(v === null || v === undefined ? "" : v).trim();
  if (!sections.length) return ["paket belum punya bagian soal"];
  const active = readTable_(getTab_(ss, "t_bank_soal")).rows.filter((q) => s(q.id) && s(q.status_aktif) === "1");
  const out = [];
  sections.forEach((x) => {
    const kat = s(x.kategori);
    const have = active.filter((q) => s(q.kategori) === kat || s(q.kategori).indexOf(kat + "/") === 0).length;
    if (have < Number(x.jumlah)) out.push(`"${kat}" butuh ${x.jumlah} soal aktif, baru ada ${have}`);
  });
  return out;
}

/** Validates and saves one exam. Returns the saved id_jenis. */
function saveExam(exam) {
  const s = (v) => String(v === null || v === undefined ? "" : v).trim();
  const errors = [];
  const isNew = !exam.original_id;
  const id = isNew ? s(exam.id_jenis).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "") : s(exam.original_id);
  const durasi = Number(exam.durasi_menit);
  if (!id) errors.push("Kode ujian kosong.");
  if (!s(exam.nama_ujian)) errors.push("Nama ujian kosong.");
  if (!(durasi > 0) || Math.round(durasi) !== durasi) errors.push("Durasi harus bilangan bulat menit, lebih dari 0.");
  const sections = (exam.sections || []).filter((x) => s(x.kategori) || Number(x.jumlah));
  if (!sections.length) errors.push("Tambahkan minimal satu bagian soal.");
  const seen = {};
  sections.forEach((x, i) => {
    const n = `Bagian ${i + 1}`;
    if (!s(x.kategori)) errors.push(`${n}: kategori kosong.`);
    if (seen[s(x.kategori)]) errors.push(`${n}: kategori "${s(x.kategori)}" sudah dipakai bagian lain.`);
    seen[s(x.kategori)] = true;
    if (!(Number(x.jumlah) > 0) || Math.round(Number(x.jumlah)) !== Number(x.jumlah)) errors.push(`${n}: jumlah soal harus bilangan bulat lebih dari 0.`);
    const k = parseKesulitan_(x.kesulitan);
    if (k.error) errors.push(`${n}: kesulitan ${k.error}.`);
    if (!SKORING_RE.test(s(x.skoring))) errors.push(`${n}: penilaian "${s(x.skoring)}" tidak dikenal.`);
  });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bpSheet = getTab_(ss, BLUEPRINT_SHEET);
  const bp = readTable_(bpSheet);
  const existing = bp.rows.find((r) => s(r.id_jenis) === id);
  if (isNew && existing) errors.push(`Kode ujian "${id}" sudah dipakai. Pilih nama lain.`);
  if (!isNew && !existing) errors.push(`Ujian "${id}" tidak ditemukan.`);

  // An active paket that can't be filled gives users a short tryout: refuse.
  if (exam.status_aktif && !errors.length) {
    shortSections_(ss, sections).forEach((m) => errors.push(`Belum bisa diaktifkan: ${m}. Simpan tanpa centang Aktif dulu.`));
  }
  if (errors.length) throw new Error(errors.join("\n"));

  const total = sections.reduce((a, x) => a + Number(x.jumlah), 0);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // Blueprint row: never touch rule_komposisi (formula in D2 fills it).
    const values = {
      id_jenis: id,
      nama_ujian: s(exam.nama_ujian),
      durasi_detik: durasi * 60,
      status_aktif: exam.status_aktif ? 1 : 0,
      deskripsi: s(exam.deskripsi),
      featured: exam.featured ? 1 : 0,
      subscriber_only: exam.subscriber_only ? 1 : 0,
      free_trial: exam.free_trial ? 1 : 0,
    };
    let row = existing ? existing._row : lastDataRow_(bpSheet) + 1;
    if (row > bpSheet.getMaxRows()) bpSheet.insertRowsAfter(bpSheet.getMaxRows(), row - bpSheet.getMaxRows() + 5);
    bp.headers.forEach((h, c) => {
      if (h in values) bpSheet.getRange(row, c + 1).setValue(values[h]);
    });

    // Rules: rewrite the whole block in place (no row deletes, so formula
    // ranges in json_builder never shrink).
    const ruleSheet = getTab_(ss, RULE_SHEET);
    const ruleTable = readTable_(ruleSheet);
    const headers = ruleTable.headers;
    const keep = ruleTable.rows.filter((r) => s(r.id_jenis) !== id);
    const mine = sections.map((x) => ({
      id_jenis: id, kategori: s(x.kategori), jumlah: Number(x.jumlah), kesulitan: s(x.kesulitan),
      budget_detik: Number(x.budget_detik) > 0 ? Number(x.budget_detik) : DEFAULT_BUDGET_DETIK, skoring: s(x.skoring),
    }));
    const block = keep.concat(mine).map((r) => headers.map((h) => (h in r ? r[h] : "")));
    const oldCount = ruleTable.rows.length;
    const need = block.length + 1;
    if (need > ruleSheet.getMaxRows()) ruleSheet.insertRowsAfter(ruleSheet.getMaxRows(), need - ruleSheet.getMaxRows() + 5);
    // The id_jenis dropdown rejects leftover rules whose paket no longer exists
    // (e.g. SKD_CPNS). Those rows are kept as they are, so lift the rule while
    // rewriting the block and put it back afterwards.
    const idRange = ruleSheet.getRange(2, headers.indexOf("id_jenis") + 1, ruleSheet.getMaxRows() - 1, 1);
    const idRule = idRange.getDataValidation();
    idRange.clearDataValidations();
    try {
      if (block.length) ruleSheet.getRange(2, 1, block.length, headers.length).setValues(block);
      if (oldCount > block.length) ruleSheet.getRange(2 + block.length, 1, oldCount - block.length, headers.length).clearContent();
    } finally {
      if (idRule) idRange.setDataValidation(idRule);
    }

    const log = changeLogSheet_(ss);
    log.appendRow([new Date(), BLUEPRINT_SHEET, JSON.stringify({ id_jenis: id }), isNew ? "ujian baru" : "ujian diubah", "",
      `${s(exam.nama_ujian)}, ${durasi} menit, ${sections.length} bagian, ${total} soal, ${exam.status_aktif ? "aktif" : "nonaktif"}`]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return id;
}

// ---------- delete

/** Rewrites a tab's data rows without the rows for id_jenis, skipping protected/formula columns. No row deletes. */
function dropRowsById_(sheet, id, skipCols) {
  const table = readTable_(sheet);
  const keep = table.rows.filter((r) => String(r.id_jenis).trim() !== id);
  const removed = table.rows.length - keep.length;
  if (!removed) return 0;
  // Dropdowns (e.g. id_jenis must exist in Paket Tryout) would reject rows that
  // move up, so lift them while writing and put the exact rules back.
  table.headers.forEach((h, c) => {
    if (skipCols.indexOf(h) !== -1) return;
    const range = sheet.getRange(2, c + 1, sheet.getMaxRows() - 1, 1);
    const rules = range.getDataValidations();
    range.clearDataValidations();
    try {
      const col = keep.map((r) => [h in r ? r[h] : ""]);
      if (col.length) sheet.getRange(2, c + 1, col.length, 1).setValues(col);
      sheet.getRange(2 + keep.length, c + 1, removed, 1).clearContent();
    } finally {
      range.setDataValidations(rules);
    }
  });
  return removed;
}

/** Is this paket already in the app's database? Then users' history depends on it. */
function examInApp_(id) {
  for (let offset = 0; ; ) {
    const res = importFromD1("t_blueprint_ujian", offset, 500);
    const batch = (res && res.result) || [];
    if (batch.some((b) => String(b.id_jenis).trim() === id)) return true;
    offset += batch.length;
    if (!batch.length || offset >= (res.total || 0)) return false;
  }
}

/** Deletes a paket that only exists in the sheet, with its sections. */
function deleteExam(id) {
  id = String(id || "").trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bpSheet = getTab_(ss, BLUEPRINT_SHEET);
  const row = readTable_(bpSheet).rows.find((r) => String(r.id_jenis).trim() === id);
  if (!row) throw new Error(`Paket ${id} tidak ditemukan.`);
  if (String(row.status_aktif).trim() === "1") throw new Error("Paket masih aktif. Hapus centang Aktif dan simpan dulu.");
  let inApp;
  try {
    inApp = examInApp_(id);
  } catch (e) {
    throw new Error("Tidak bisa mengecek aplikasi, jadi paket tidak dihapus. Coba lagi nanti.");
  }
  // A paket without sections can never be started (rule_komposisi "[]"), so no
  // user has results or a free trial from it: safe to delete even if it is in the app.
  const hasSections = readTable_(getTab_(ss, RULE_SHEET)).rows.some((r) => String(r.id_jenis).trim() === id)
    || String(row.rule_komposisi).trim() !== "[]";
  if (inApp && hasSections) throw new Error("Paket ini sudah ada di aplikasi: nilai dan riwayat pengguna memakainya. Jangan dihapus, cukup nonaktifkan.");
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const removedRules = dropRowsById_(getTab_(ss, RULE_SHEET), id, []);
    dropRowsById_(bpSheet, id, ["rule_komposisi"]);
    changeLogSheet_(ss).appendRow([new Date(), BLUEPRINT_SHEET, JSON.stringify({ id_jenis: id }), "paket dihapus", String(row.nama_ujian), `${removedRules} bagian soal ikut dihapus`]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return id;
}

/** Deletes sections whose paket no longer exists (orphans). */
function deleteOrphanSections(id) {
  id = String(id || "").trim();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (readTable_(getTab_(ss, BLUEPRINT_SHEET)).rows.some((r) => String(r.id_jenis).trim() === id)) {
    throw new Error(`Paket ${id} masih ada. Hapus lewat paketnya.`);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const n = dropRowsById_(getTab_(ss, RULE_SHEET), id, []);
    changeLogSheet_(ss).appendRow([new Date(), RULE_SHEET, JSON.stringify({ id_jenis: id }), "bagian dihapus", "", `${n} bagian tanpa paket`]);
    SpreadsheetApp.flush();
    return n;
  } finally {
    lock.releaseLock();
  }
}
