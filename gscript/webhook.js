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
];

// Sheets the CLI may append to, and the columns it must never write.
const WEBHOOK_APPEND_RULES = {
  t_bank_soal: { blocked: ["id"] },
  t_blueprint_ujian: { blocked: ["rule_komposisi"] },
  rule_komposisi__t_blueprint_ujian: { blocked: [] },
};

const WEBHOOK_MAX_ROWS = 500;

// The "sheet-webhook" deployment that CI keeps updating (see deploy.yml).
const WEBHOOK_URL =
  "https://script.google.com/macros/s/AKfycbywOwX051eQ7bMsGxXczJXLjaPeb2pt4VxJ-c1XhuH4xAWkCObVf9vlnCD8BI9vh14j/exec";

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
  const sheet = ss.getSheetByName(name);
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

function doGet(e) {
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
    const sheet = ss.getSheetByName(body.sheet);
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

    let nextId = null;
    if (body.sheet === "t_bank_soal") {
      const idCol = headers.indexOf("id");
      const ids = last > 1
        ? sheet.getRange(2, idCol + 1, last - 1, 1).getValues().map((r) => Number(r[0]))
        : [];
      nextId = ids.reduce((m, v) => (isFinite(v) && v > m ? v : m), 0) + 1;
    }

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
