/**
 * Daily health check: emails every sheet collaborator when something would
 * break the app for students. Sends nothing on a healthy day, so it never nags.
 * Menu: TuntasIn -> Cek kesehatan sekarang / Aktifkan cek harian.
 * Cost: none (Apps Script triggers and MailApp are free within daily quotas).
 */

function findHealthIssues_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const read = (name) => {
    const sh = ss.getSheetByName(name);
    const last = lastDataRow_(sh);
    if (last < 2) return [];
    const values = sh.getRange(1, 1, last, sh.getLastColumn()).getDisplayValues();
    const h = values[0];
    return values.slice(1).map((r, i) => {
      const o = { _row: i + 2 };
      h.forEach((k, c) => (o[k] = String(r[c]).trim()));
      return o;
    });
  };
  const blueprints = read("t_blueprint_ujian");
  const rules = read("rule_komposisi__t_blueprint_ujian");
  const soal = read("t_bank_soal").filter((q) => q.id);
  const active = soal.filter((q) => q.status_aktif === "1");
  const matches = (kat, rule) => kat === rule || kat.indexOf(rule + "/") === 0;

  const issues = [];
  blueprints.forEach((bp) => {
    if (bp.rule_komposisi.charAt(0) === "#") {
      issues.push(`t_blueprint_ujian baris ${bp._row} (${bp.id_jenis}): rule_komposisi menampilkan ${bp.rule_komposisi}. Export akan berhenti sampai ini diperbaiki.`);
    }
    if (bp.status_aktif !== "1") return;
    const own = rules.filter((r) => r.id_jenis === bp.id_jenis);
    if (!own.length) {
      issues.push(`Tryout AKTIF "${bp.id_jenis}" tidak punya aturan soal (rule_komposisi []). Siswa yang membukanya akan mendapat error.`);
      return;
    }
    own.forEach((r) => {
      const have = active.filter((q) => matches(q.kategori, r.kategori)).length;
      const need = Number(r.jumlah) || 0;
      if (have < need) {
        issues.push(`Tryout AKTIF "${bp.id_jenis}": kategori "${r.kategori}" butuh ${need} soal aktif, baru ada ${have}. Tryout akan kekurangan soal.`);
      }
    });
  });
  const pending = soal.length - active.length;
  return { issues: issues, pending: pending };
}

function dailyHealthCheck() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const result = findHealthIssues_();
  if (!result.issues.length) return;
  const emails = healthRecipients_(ss);
  if (!emails.length) return;
  const body = [
    `Cek harian TuntasIn menemukan ${result.issues.length} masalah yang berdampak ke siswa:`,
    "",
    ...result.issues.map((i, n) => `${n + 1}. ${i}`),
    "",
    `Info: ${result.pending} soal berstatus 0 (menunggu review atau dipensiunkan). Buka TuntasIn -> Review soal baru untuk meninjau.`,
    "",
    `Sheet: ${ss.getUrl()}`,
    "Email ini hanya dikirim jika ada masalah. Matikan lewat TuntasIn -> Matikan cek harian.",
  ].join("\n");
  MailApp.sendEmail(emails.join(","), `[TuntasIn] ${result.issues.length} masalah perlu diperbaiki`, body);
}

function healthRecipients_(ss) {
  const set = {};
  const add = (u) => {
    const e = u && u.getEmail && u.getEmail();
    if (e) set[e.toLowerCase()] = true;
  };
  add(ss.getOwner());
  ss.getEditors().forEach(add);
  return Object.keys(set);
}

/** Menu: run the check now and show the result without emailing. */
function runHealthCheckNow() {
  const result = findHealthIssues_();
  const ui = SpreadsheetApp.getUi();
  const text = result.issues.length
    ? result.issues.map((i, n) => `${n + 1}. ${i}`).join("\n\n")
    : "Tidak ada masalah. Semua tryout aktif punya cukup soal.";
  ui.alert(`Cek kesehatan (${result.issues.length} masalah)`, `${text}\n\nInfo: ${result.pending} soal berstatus 0.`, ui.ButtonSet.OK);
}

function enableDailyHealthCheck() {
  disableDailyHealthCheck_(true);
  ScriptApp.newTrigger("dailyHealthCheck").timeBased().everyDays(1).atHour(7).inTimezone("Asia/Jakarta").create();
  const emails = healthRecipients_(SpreadsheetApp.getActiveSpreadsheet());
  SpreadsheetApp.getUi().alert(`Cek harian aktif setiap pukul 07.00 WIB.\nEmail dikirim hanya jika ada masalah, ke:\n${emails.join("\n")}`);
}

function disableDailyHealthCheck() {
  disableDailyHealthCheck_(false);
}

function disableDailyHealthCheck_(silent) {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "dailyHealthCheck")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  if (!silent) SpreadsheetApp.getUi().alert("Cek harian dimatikan.");
}
