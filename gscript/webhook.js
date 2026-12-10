/**
 * Web App endpoints for the CLI in /cli (see CMS_GUIDE.md).
 * Deploy: Deploy -> New deployment -> Web app, execute as Me, access Anyone.
 * Auth: Script Property SHEET_WEBHOOK_TOKEN. GET takes ?token=, POST takes {"token": ...}
 * in the JSON body (Apps Script does not expose request headers).
 */

const WEBHOOK_READ_SHEETS = [
  "t_bank_soal",
  "t_blueprint_ujian",
  "rule_komposisi__t_blueprint_ujian",
  "t_paket_ujian",
  "t_promo",
  "t_referral_config",
  "t_blogs",
  "t_sla",
  "t_archetype_rules",
  "t_insight_rules",
];

// Sheets the CLI may append to, and the columns it must never write.
const WEBHOOK_APPEND_RULES = {
  t_bank_soal: { blocked: ["id", "hapus"] },
  t_blueprint_ujian: { blocked: ["rule_komposisi", "hapus"] },
  rule_komposisi__t_blueprint_ujian: { blocked: [] },
  t_paket_ujian: { blocked: [] },
  t_promo: { blocked: [] },
  t_referral_config: { blocked: [] },
  t_blogs: { blocked: [] },
  t_sla: { blocked: [] },
  t_archetype_rules: { blocked: [] },
  t_insight_rules: { blocked: [] },
};

const WEBHOOK_MAX_ROWS = 500;

// Columns that identify a row for an edit (kept in sync with KEY_COLUMNS in cli/validate.mjs).
const WEBHOOK_UPDATE_KEYS = {
  t_bank_soal: ["id"],
  t_blueprint_ujian: ["id_jenis"],
  rule_komposisi__t_blueprint_ujian: ["id_jenis", "kategori"],
  t_paket_ujian: ["id_paket"],
  t_promo: ["id"],
  t_referral_config: ["id"],
  t_blogs: ["id_blog"],
  t_sla: ["id"],
  t_archetype_rules: ["id"],
  t_insight_rules: ["id"],
};
const CHANGE_LOG_SHEET = "log_perubahan";
// Highest t_bank_soal id ever handed out, so deleted ids are never reused.
const ID_HIGH_WATER_PROP = "T_BANK_SOAL_LAST_ID";

// The "sheet-webhook" deployment that CI keeps updating (see deploy.yml).
const WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbywOwX051eQ7bMsGxXczJXLjaPeb2pt4VxJ-c1XhuH4xAWkCObVf9vlnCD8BI9vh14j/exec";

// For HtmlService templates: JSON that is safe inside <script> ("<" escaped).
function jsonForHtml_(value) {
  return JSON.stringify(value === undefined ? null : value).replace(/</g, "\\u003c");
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function checkWebhookToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(
    "SHEET_WEBHOOK_TOKEN",
  );
  if (!expected || expected.length < 32) {
    throw new Error("SHEET_WEBHOOK_TOKEN is not configured");
  }
  if (typeof token !== "string" || token !== expected) {
    throw new Error("Unauthorized");
  }
}

// Last row with a value in column A. getLastRow() is unreliable on sheets
// whose formula columns spill empty strings down the whole column.
function lastDataRow_(sheet) {
  const colA = sheet.getRange(1, 1, sheet.getMaxRows(), 1).getValues();
  for (let i = colA.length - 1; i >= 0; i--) {
    if (colA[i][0] !== "" && colA[i][0] !== null) return i + 1;
  }
  return 0;
}

function readSheet_(ss, name) {
  const sheet = getTab_(ss, name);
  if (!sheet) throw new Error(`Sheet not found: ${name}`);
  const last = lastDataRow_(sheet);
  const width = sheet.getLastColumn();
  if (last === 0 || width === 0) return { headers: [], rows: [] };
  const values = sheet.getRange(1, 1, last, width).getValues();
  const headers = values[0].map(String);
  const rows = values.slice(1).map((r, i) => {
    const obj = { _row: i + 2 };
    headers.forEach((h, c) => {
      if (h) obj[h] = r[c] instanceof Date ? r[c].toISOString() : r[c];
    });
    return obj;
  });
  return { headers, rows };
}

/** GET with ?token= is the AI webhook; without it, the full-page CMS (webapp.js). */
function doGet(e) {
  if (e && e.parameter && e.parameter.token !== undefined) return webhookGet_(e);
  return webUi_(e);
}

function webhookGet_(e) {
  try {
    checkWebhookToken_(e && e.parameter && e.parameter.token);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = {};
    WEBHOOK_READ_SHEETS.forEach((name) => (sheets[name] = readSheet_(ss, name)));
    return jsonOut_({ ok: true, pulledAt: new Date().toISOString(), sheets });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message });
  }
}

/**
 * Body: {"token": "...", "sheet": "t_bank_soal", "rows": [{col: value, ...}]}
 * Append-only. status_aktif is forced to 0. t_bank_soal ids are assigned here.
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    checkWebhookToken_(body.token);

    if (body.action === "update") {
      lock.waitLock(30000);
      return jsonOut_(updateRows_(body));
    }
    if (body.action === "analytics") {
      const payload = {};
      if (body.datasets !== undefined) payload.datasets = body.datasets;
      if (body.since !== undefined) payload.since = body.since;
      if (body.until !== undefined) payload.until = body.until;
      if (body.limit !== undefined) payload.limit = body.limit;
      if (body.includeAnswers !== undefined) payload.includeAnswers = body.includeAnswers;
      const res = exportAnalytics_(payload);
      return jsonOut_({
        ok: true,
        exportedAt: res.exportedAt,
        params: res.params,
        counts: res.counts,
        datasets: res.datasets,
      });
    }
    if (body.action) {
      // agentAction_ takes the lock itself where it writes (approveQuestions locks too).
      const result = agentAction_(body);
      if (!result) throw new Error(`Unknown action "${body.action}"`);
      return jsonOut_(result);
    }

    const rule = WEBHOOK_APPEND_RULES[body.sheet];
    if (!rule) throw new Error(`Appending to "${body.sheet}" is not allowed`);
    if (!Array.isArray(body.rows) || body.rows.length === 0) {
      throw new Error("rows must be a non-empty array");
    }
    if (body.rows.length > WEBHOOK_MAX_ROWS) {
      throw new Error(`Max ${WEBHOOK_MAX_ROWS} rows per request`);
    }

    lock.waitLock(30000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = getTab_(ss, body.sheet);
    if (!sheet) throw new Error(`Sheet not found: ${body.sheet}`);
    const headers = sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0]
      .map(String);

    body.rows.forEach((row, i) => {
      if (typeof row !== "object" || row === null || Array.isArray(row)) {
        throw new Error(`rows[${i}] must be an object`);
      }
      Object.keys(row).forEach((k) => {
        if (!headers.includes(k)) throw new Error(`rows[${i}]: unknown column "${k}"`);
        if (rule.blocked.includes(k)) {
          throw new Error(`rows[${i}]: column "${k}" is not writable`);
        }
      });
    });

    const last = lastDataRow_(sheet);
    // Writes outside the grid fail, and a full tab (e.g. t_blueprint_ujian) has
    // no spare rows. Grow it first; rules and validation ending at the last row
    // stretch with it.
    const spare = sheet.getMaxRows() - last;
    if (spare < body.rows.length) {
      sheet.insertRowsAfter(sheet.getMaxRows(), body.rows.length - spare + 50);
    }

    let nextId = body.sheet === "t_bank_soal" ? nextSoalId_(sheet, headers, last) : null;

    const assignedIds = [];
    const values = body.rows.map((row) =>
      headers.map((h) => {
        if (h === "status_aktif") return 0;
        if (h === "id" && nextId !== null) {
          assignedIds.push(nextId);
          return nextId++;
        }
        if (rule.blocked.includes(h)) return "";
        const v = row[h];
        if (body.sheet === "t_blueprint_ujian" && h in BLUEPRINT_LOCKED_) return BLUEPRINT_LOCKED_[h];
        return v === undefined || v === null ? "" : v;
      }),
    );

    // Formula columns are left untouched: write the blocks between them only.
    let start = 0;
    headers.forEach((h, c) => {
      const isGap = body.sheet !== "t_bank_soal" && rule.blocked.includes(h);
      const isEnd = c === headers.length - 1;
      if (isGap || isEnd) {
        const end = isGap ? c : c + 1;
        if (end > start) {
          sheet
            .getRange(last + 1, start + 1, values.length, end - start)
            .setValues(values.map((r) => r.slice(start, end)));
        }
        start = c + 1;
      }
    });
    SpreadsheetApp.flush();
    if (assignedIds.length) {
      PropertiesService.getScriptProperties().setProperty(
        ID_HIGH_WATER_PROP,
        String(assignedIds[assignedIds.length - 1]),
      );
    }

    return jsonOut_({
      ok: true,
      sheet: body.sheet,
      appended: values.length,
      firstRow: last + 1,
      ids: assignedIds,
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: err.message });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

/**
 * Body: {"action": "update", "sheet": ..., "updates": [{"key": {...}, "set": {...}}]}
 * Edits existing rows found by their key columns. All rows are located and
 * checked before anything is written, so a bad entry changes nothing. Every
 * changed cell is recorded in the log_perubahan tab, and an edited question or
 * exam goes back to status_aktif = 0 for review.
 */
function updateRows_(body) {
  const keys = WEBHOOK_UPDATE_KEYS[body.sheet];
  if (!keys) throw new Error(`Editing "${body.sheet}" is not allowed`);
  if (!Array.isArray(body.updates) || body.updates.length === 0) {
    throw new Error("updates must be a non-empty array");
  }
  if (body.updates.length > WEBHOOK_MAX_ROWS) throw new Error(`Max ${WEBHOOK_MAX_ROWS} updates per request`);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getTab_(ss, body.sheet);
  if (!sheet) throw new Error(`Sheet not found: ${body.sheet}`);
  const last = lastDataRow_(sheet);
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const blocked = keys
    .concat(WEBHOOK_APPEND_RULES[body.sheet].blocked)
    .concat(body.allowStatus === true ? [] : ["status_aktif"]);
  const statusCol = headers.indexOf("status_aktif");
  const same = (a, b) => String(a).trim() === String(b).trim();

  // Locate and check everything first.
  const plan = body.updates.map((u, i) => {
    if (!u || typeof u.key !== "object" || typeof u.set !== "object") {
      throw new Error(`updates[${i}] needs "key" and "set" objects`);
    }
    keys.forEach((k) => {
      if (u.key[k] === undefined || u.key[k] === "") throw new Error(`updates[${i}]: key needs "${k}"`);
    });
    const cols = Object.keys(u.set);
    if (!cols.length) throw new Error(`updates[${i}]: nothing to set`);
    cols.forEach((c) => {
      if (!headers.includes(c)) throw new Error(`updates[${i}]: unknown column "${c}"`);
      if (blocked.includes(c)) throw new Error(`updates[${i}]: column "${c}" is not editable`);
      if (body.sheet === "t_blueprint_ujian" && c in BLUEPRINT_LOCKED_) throw new Error(`updates[${i}]: column "${c}" is fixed at ${BLUEPRINT_LOCKED_[c]}`);
    });
    const extraKeys =
      body.sheet === "rule_komposisi__t_blueprint_ujian" && u.key.kesulitan !== undefined && u.key.kesulitan !== ""
        ? keys.concat(["kesulitan"])
        : keys;
    const hits = [];
    if (u.key._row !== undefined && u.key._row !== "") {
      const idx = Number(u.key._row) - 1;
      if (idx >= 1 && idx < values.length && extraKeys.every((k) => same(values[idx][headers.indexOf(k)], u.key[k]))) {
        hits.push(idx);
      }
    } else {
      for (let r = 1; r < values.length; r++) {
        if (extraKeys.every((k) => same(values[r][headers.indexOf(k)], u.key[k]))) hits.push(r);
      }
    }
    if (hits.length !== 1) {
      throw new Error(`updates[${i}] ${JSON.stringify(u.key)}: ${hits.length ? "matches several rows" : "no such row"}`);
    }
    return { row: hits[0], key: u.key, set: u.set };
  });

  assertWebhookUpdatesSafe_(ss, body.sheet, plan, values, headers);

  const log = changeLogSheet_(ss);
  const now = new Date();
  const logRows = [];
  plan.forEach(({ row, key, set }) => {
    Object.keys(set).forEach((c) => {
      const col = headers.indexOf(c);
      const before = values[row][col];
      const after = set[c] === null || set[c] === undefined ? "" : set[c];
      if (same(before, after)) return;
      sheet.getRange(row + 1, col + 1).setValue(after);
      logRows.push([now, body.sheet, JSON.stringify(key), c, String(before), String(after)]);
    });
    if (statusCol !== -1) sheet.getRange(row + 1, statusCol + 1).setValue(0);
  });
  if (logRows.length) log.getRange(log.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
  SpreadsheetApp.flush();

  return { ok: true, sheet: body.sheet, updated: plan.length, cells: logRows.length, backToReview: statusCol !== -1 };
}

// Never reuse an id, even if rows were deleted from the sheet: D1 may still
// hold them, and past tryout reviews point at them by id. The caller stores
// the last id it hands out in ID_HIGH_WATER_PROP.
function nextSoalId_(sheet, headers, last) {
  const idCol = headers.indexOf("id");
  const ids = last > 1 ? sheet.getRange(2, idCol + 1, last - 1, 1).getValues().map((r) => Number(r[0])) : [];
  const sheetMax = ids.reduce((m, v) => (isFinite(v) && v > m ? v : m), 0);
  const seenMax = Number(PropertiesService.getScriptProperties().getProperty(ID_HIGH_WATER_PROP)) || 0;
  return Math.max(sheetMax, seenMax) + 1;
}

function changeLogSheet_(ss) {
  let log = getTab_(ss, CHANGE_LOG_SHEET);
  if (!log) {
    log = ss.insertSheet(tabTitle_(CHANGE_LOG_SHEET));
    log.getRange(1, 1, 1, 6).setValues([["waktu", "sheet", "kunci", "kolom", "nilai_lama", "nilai_baru"]]).setFontWeight("bold");
    log.setFrozenRows(1);
    log.setTabColor("#e69138");
  }
  return log;
}
