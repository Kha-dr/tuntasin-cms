/**
 * Menu: TuntasIn -> Review soal baru. Lists t_bank_soal rows waiting for review
 * (status_aktif != 1), renders them like the app does, and activates the ones
 * the reviewer approves. Approvals are logged in log_perubahan.
 */

const REVIEW_FIELDS = [
  "id", "kategori", "kesulitan", "soal",
  "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e",
  "kunci_jawaban", "penjelasan_jawaban",
  "alasan_a", "alasan_b", "alasan_c", "alasan_d", "alasan_e",
];

function showReviewDialog() {
  const html = HtmlService.createHtmlOutputFromFile("reviewDialog").setWidth(1100).setHeight(720);
  SpreadsheetApp.getUi().showModalDialog(html, "Review soal baru");
}

/** Returns { questions, rules } so the dialog can score GRADASI options like the app. */
function getPendingQuestions() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ruleSheet = ss.getSheetByName("rule_komposisi__t_blueprint_ujian");
  const ruleLast = lastDataRow_(ruleSheet);
  const ruleValues = ruleLast > 1 ? ruleSheet.getRange(1, 1, ruleLast, ruleSheet.getLastColumn()).getValues() : [[]];
  const rh = ruleValues[0].map(String);
  const rules = ruleValues.slice(1).map((r) => ({
    kategori: String(r[rh.indexOf("kategori")]).trim(),
    skoring: String(r[rh.indexOf("skoring")]).trim(),
  }));
  return { questions: pendingRows_(ss.getSheetByName("t_bank_soal")), rules: rules };
}

function pendingRows_(sheet) {
  const last = lastDataRow_(sheet);
  if (last < 2) return [];
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const col = (h) => headers.indexOf(h);
  const statusCol = col("status_aktif");
  const hidden = hiddenRows_(sheet, last);
  return values
    .slice(1)
    .filter((r, i) => !hidden[i + 1])
    .filter((r) => String(r[col("id")]).trim() !== "" && String(r[statusCol]).trim() !== "1")
    .map((r) => {
      const q = {};
      REVIEW_FIELDS.forEach((f) => {
        const v = col(f) === -1 ? "" : r[col(f)];
        q[f] = v instanceof Date ? v.toISOString() : v;
      });
      return q;
    });
}

/**
 * Rows hidden by hand (right-click -> Hide row) are treated as retired and left
 * out of the review list. Filter views and basic filters do not count. One API
 * call instead of isRowHiddenByUser per row. Returns flags indexed by row - 1.
 */
function hiddenRows_(sheet, last) {
  const res = Sheets.Spreadsheets.get(SpreadsheetApp.getActiveSpreadsheet().getId(), {
    ranges: [`'${sheet.getName()}'!A1:A${last}`],
    fields: "sheets(data(rowMetadata(hiddenByUser)))",
  });
  const meta = (res.sheets[0].data[0].rowMetadata || []);
  return meta.map((m) => !!(m && m.hiddenByUser));
}

/** Sets status_aktif = 1 for the given ids. Returns the ids actually changed. */
function approveQuestions(ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName("t_bank_soal");
    const last = lastDataRow_(sheet);
    const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
    const headers = values[0].map(String);
    const idCol = headers.indexOf("id");
    const statusCol = headers.indexOf("status_aktif");
    const wanted = new Set(ids.map((x) => String(x).trim()));
    const now = new Date();
    const logRows = [];
    const done = [];
    for (let r = 1; r < values.length; r++) {
      const id = String(values[r][idCol]).trim();
      if (!wanted.has(id) || String(values[r][statusCol]).trim() === "1") continue;
      sheet.getRange(r + 1, statusCol + 1).setValue(1);
      logRows.push([now, "t_bank_soal", JSON.stringify({ id: values[r][idCol] }), "status_aktif", String(values[r][statusCol]), "1 (approved in review)"]);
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
