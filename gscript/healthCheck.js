/**
 * Health check: problems that would break a tryout for users (an active paket without
 * enough active questions or without rules, a broken rule_komposisi formula). Used by the
 * AI's doctor command and TuntasIn -> Pengaturan -> Cek kesehatan sekarang (on screen). The CMS sends no email.
 */

function findHealthIssues_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const read = (name) => {
    const sh = getTab_(ss, name);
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
  const blueprints = read("t_blueprint_ujian").filter((bp) => bp.id_jenis && !isTruthyFlag_(bp.hapus));
  const rules = read("rule_komposisi__t_blueprint_ujian").filter((r) => r.id_jenis);
  const soal = read("t_bank_soal").filter((q) => q.id && !isTruthyFlag_(q.hapus));
  const active = soal.filter((q) => isTruthyFlag_(q.status_aktif));

  const issues = [];
  blueprints.forEach((bp) => {
    if (bp.rule_komposisi && bp.rule_komposisi.charAt(0) === "#") {
      issues.push(`Paket Tryout baris ${bp._row} (${bp.id_jenis}): rule_komposisi menampilkan ${bp.rule_komposisi}. Export akan berhenti sampai ini diperbaiki.`);
    }
  });
  issues.push.apply(issues, findActiveBlueprintStockIssues_(blueprints, rules, active));
  const warnings = findActiveBlueprintStockWarnings_(blueprints, rules, active);
  const pending = soal.length - active.length;
  return { issues: issues, warnings: warnings, pending: pending };
}

/**
 * The daily email check was removed. A sheet that turned it on still has a time trigger
 * calling this name: it deletes that trigger and sends nothing.
 */
function dailyHealthCheck() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "dailyHealthCheck")
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

/** Menu: run the check now and show the result on screen. */
function runHealthCheckNow() {
  const result = findHealthIssues_();
  const ui = SpreadsheetApp.getUi();
  const text = result.issues.length
    ? `Belum bisa dikirim:\n${formatStockIssues_(result.issues)}`
    : "Tidak ada yang menghalangi pengiriman.";
  const warn = result.warnings.length ? `\n\nTetap bisa dikirim, tapi perlu diketahui:\n${formatStockIssues_(result.warnings)}` : "";
  ui.alert(`Cek kesehatan (${result.issues.length} masalah)`, `${text}${warn}\n\nInfo: ${result.pending} soal belum aktif.`, ui.ButtonSet.OK);
}
