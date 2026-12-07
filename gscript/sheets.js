/**
 * Maps database table names to Google Sheet names.
 */
const TABLE_TO_SHEET_MAP = {
  t_bank_soal: "t_bank_soal",
  t_blueprint_ujian: "t_blueprint_ujian",
  t_paket_ujian: "t_paket_ujian",
  t_feedback_soal: "t_feedback_soal",
  t_log_transaksi: "rekap_pembayaran",
  t_promo: "t_promo",
  t_blogs: "t_blogs",
  t_sla: "t_sla",
  t_archetype_rules: "t_archetype_rules",
  t_insight_rules: "t_insight_rules",
  t_referral_config: "t_referral_config",
  rekap_akun: "akun_mencurigakan",
};

/**
 * Reads a chunk of data from D1 and writes it to the sheet using Sheets API.
 */
// Columns the app reads as ISO date-time text (new Date(), text comparison with
// toISOString() values, ORDER BY). Sheets keeps dates as serial day numbers in
// the spreadsheet's timezone, so both directions convert.
const DATE_COLUMNS = {
  t_promo: ["batas_waktu"],
  t_blogs: ["timestamp"],
  t_feedback_soal: ["timestamp"],
  rekap_akun: ["terakhir"],
};

/** Sheet date serial (days since 1899-12-30, wall clock in tz) -> UTC ISO string. */
function serialToIso_(serial, tz) {
  const wall = new Date(Math.round((serial - 25569) * 86400) * 1000);
  const text = Utilities.formatDate(wall, "UTC", "yyyy-MM-dd HH:mm:ss");
  return Utilities.parseDate(text, tz, "yyyy-MM-dd HH:mm:ss").toISOString();
}

/** ISO or "YYYY-MM-DD HH:MM:SS" text -> sheet date serial in tz. Anything else is returned unchanged. */
function isoToSerial_(value, tz) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value;
  // A value without an offset (e.g. SQLite CURRENT_TIMESTAMP) is UTC.
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(value) || value.length <= 10 ? value : value.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return value;
  const wall = Utilities.parseDate(Utilities.formatDate(d, tz, "yyyy-MM-dd HH:mm:ss"), "UTC", "yyyy-MM-dd HH:mm:ss");
  return wall.getTime() / 86400000 + 25569;
}

// Import clears the whole tab, which would delete the rule_komposisi formula.
const IMPORT_BLOCKED = ["t_blueprint_ujian"];
// D1 holds data the sheet only displays; exporting them would overwrite real records.
const EXPORT_BLOCKED = ["t_log_transaksi", "t_feedback_soal", "rekap_akun"];

function readChunkFromD1ToSheet(tableName, offset, limit, isFirstChunk) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);
  if (IMPORT_BLOCKED.includes(tableName)) {
    throw new Error(`${tableName} cannot be imported: it would delete the rule_komposisi formula`);
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spreadsheetId = ss.getId();
  let sheet = getTab_(ss, sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(tabTitle_(sheetName));
  }

  if (isFirstChunk) {
    // Clear sheet using API
    Sheets.Spreadsheets.Values.clear({}, spreadsheetId, `'${sheet.getName()}'`);
  }

  const result = importFromD1(tableName, offset, limit);

  if (result && result.result && result.result.length > 0) {
    const data = result.result;
    const headers = Object.keys(data[0]);
    const rows = data.map((row) => {
      return headers.map((header) => (row[header] !== null ? row[header] : ""));
    });

    let valuesToWrite;
    let rangeToWrite;

    if (isFirstChunk) {
      valuesToWrite = [headers, ...rows];
      rangeToWrite = `'${sheet.getName()}'!A1`;
    } else {
      valuesToWrite = rows;
      // Get last row to append
      const lastRow = sheet.getLastRow();
      rangeToWrite = `'${sheet.getName()}'!A${lastRow + 1}`;
    }

    // Date columns come back as real sheet dates in the sheet's timezone, so
    // editors see local time and the next export converts them back exactly.
    const tz = ss.getSpreadsheetTimeZone();
    const dateCols = (DATE_COLUMNS[tableName] || []).map((h) => headers.indexOf(h)).filter((i) => i !== -1);
    rows.forEach((r) => dateCols.forEach((i) => { r[i] = isoToSerial_(r[i], tz); }));

    // RAW: D1 text is stored as-is. USER_ENTERED would turn text starting with
    // "=" (e.g. user-submitted feedback) into a live formula.
    Sheets.Spreadsheets.Values.update(
      { values: valuesToWrite },
      spreadsheetId,
      rangeToWrite,
      { valueInputOption: "RAW" },
    );
    dateCols.forEach((i) => sheet.getRange(2, i + 1, sheet.getMaxRows() - 1, 1).setNumberFormat("yyyy-mm-dd hh:mm:ss"));
  }

  if (tableName === "t_feedback_soal") linkFeedbackToSoal_(ss, sheet);

  return {
    total: result.total,
    count: result.result ? result.result.length : 0,
  };
}

/**
 * After importing t_feedback_soal: makes each id_soal a link to its row in
 * t_bank_soal and adds a "soal (cuplikan)" column with the start of the
 * question, so feedback can be read next to the question it is about.
 * Unknown ids stay plain with a note. Re-run on every import chunk; cheap.
 */
function linkFeedbackToSoal_(ss, sheet) {
  const last = lastDataRow_(sheet);
  if (last < 2) return;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const idCol = headers.indexOf("id_soal") + 1;
  if (!idCol) return;

  const bank = getTab_(ss, "t_bank_soal");
  const bankLast = lastDataRow_(bank);
  const bankHeaders = bank.getRange(1, 1, 1, bank.getLastColumn()).getValues()[0].map(String);
  const bankId = bankHeaders.indexOf("id") + 1;
  const bankSoal = bankHeaders.indexOf("soal") + 1;
  const ids = bank.getRange(2, bankId, Math.max(bankLast - 1, 1), 1).getValues();
  const texts = bank.getRange(2, bankSoal, Math.max(bankLast - 1, 1), 1).getValues();
  const rowOf = {};
  ids.forEach((r, i) => { if (String(r[0]).trim() !== "") rowOf[String(r[0]).trim()] = i; });

  const plain = (s) => String(s).replace(/<svg[\s\S]*?<\/svg>/gi, "[gambar]").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const gid = bank.getSheetId();
  const cells = sheet.getRange(2, idCol, last - 1, 1);
  const rich = [];
  const notes = [];
  const previews = [];
  cells.getValues().forEach((r) => {
    const id = String(r[0]).trim();
    const i = rowOf[id];
    const builder = SpreadsheetApp.newRichTextValue().setText(id);
    if (i !== undefined) {
      builder.setLinkUrl(`#gid=${gid}&range=A${i + 2}`);
      notes.push([""]);
      previews.push([plain(texts[i][0]).slice(0, 140)]);
    } else {
      notes.push([id ? "Soal dengan id ini tidak ada di t_bank_soal." : ""]);
      previews.push([""]);
    }
    rich.push([builder.build()]);
  });
  cells.setRichTextValues(rich).setNotes(notes);
  cells.setFontColors(notes.map((n) => [n[0] ? "#dc2626" : null]));

  const previewCol = headers.length + (headers.includes("soal (cuplikan)") ? 0 : 1);
  sheet.getRange(1, previewCol).setValue("soal (cuplikan)").setFontWeight("bold")
    .setNote("Otomatis saat Import: awal teks soal dari t_bank_soal. Tidak diekspor.");
  sheet.getRange(2, previewCol, previews.length, 1).setValues(previews);
}

/**
 * Gets data from a sheet to be exported, filtering out hidden rows using Sheets API.
 * @param {string} tableName
 * @returns {object} { headers: Array, rows: Array }
 */
function getSheetDataForExport(tableName, keepFlagged) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);
  if (EXPORT_BLOCKED.includes(tableName)) {
    throw new Error(`${tableName} is read-only and cannot be exported`);
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spreadsheetId = ss.getId();
  const sheet = getTab_(ss, sheetName);

  if (!sheet) throw new Error(`Sheet not found: ${sheetName}`);
  // Without the D2 formula every paket would reach the app with no sections.
  if (tableName === "t_blueprint_ujian" && !sheet.getRange("D2").getFormula()) {
    throw new Error("Rumus rule_komposisi di Paket Tryout D2 hilang (baris 2 mungkin terhapus). Jalankan TuntasIn → Pengaturan → Setup / format sheet dulu.");
  }

  // Fetch row data (values) and metadata (visibility) using Sheets API
  const response = Sheets.Spreadsheets.get(spreadsheetId, {
    ranges: [`'${sheet.getName()}'`],
    fields:
      "sheets(data(rowData(values/userEnteredValue,values/effectiveValue,values/formattedValue,values/effectiveFormat/numberFormat),rowMetadata(hiddenByFilter,hiddenByUser)))",
  });
  const tz = ss.getSpreadsheetTimeZone();

  const sheetData = response.sheets[0].data[0];
  if (!sheetData || !sheetData.rowData || sheetData.rowData.length <= 1) {
    return { headers: [], rows: [] };
  }

  const allRowData = sheetData.rowData;
  const rowMetadata = sheetData.rowMetadata || [];

  // Helper to extract string values from API response. A cell showing a formula
  // error (#REF!, #N/A) would otherwise export as "", e.g. an empty
  // rule_komposisi that crashes the app, so it stops the export instead.
  const extractValues = (row, rowNumber) => {
    if (!row.values) return [];
    return row.values.map((cell, c) => {
      if (cell.effectiveValue && cell.effectiveValue.errorValue) {
        const col = String.fromCharCode(65 + c);
        throw new Error(
          `${sheetName}!${col}${rowNumber} shows ${cell.formattedValue || "a formula error"}: ${cell.effectiveValue.errorValue.message || "fix it before exporting"}`,
        );
      }
      if (!cell.effectiveValue) return "";
      // Sheets stores dates as serial numbers; the app expects ISO text.
      const fmt = cell.effectiveFormat && cell.effectiveFormat.numberFormat;
      if (cell.effectiveValue.numberValue !== undefined && fmt && (fmt.type === "DATE" || fmt.type === "DATE_TIME")) {
        return serialToIso_(cell.effectiveValue.numberValue, tz);
      }
      // Numbers go out as text: a JS number reaches D1 as a REAL, so a TEXT column
      // (an answer option of 162000) stored "162000.0" and the app showed it that way.
      // Number columns (kesulitan, status_aktif, harga) turn the text back into numbers.
      return cell.effectiveValue.stringValue !== undefined
        ? cell.effectiveValue.stringValue
        : cell.effectiveValue.numberValue !== undefined
          ? String(cell.effectiveValue.numberValue)
          : cell.effectiveValue.boolValue !== undefined
            ? cell.effectiveValue.boolValue
            : "";
    });
  };

  const allHeaders = extractValues(allRowData[0], 1);
  // `hapus` (Bank Soal, Paket Tryout) is sheet-only: a ticked row is waiting to be
  // deleted on Kirim ke aplikasi, so it is left out and the column is never sent.
  const hapusCol = allHeaders.indexOf("hapus");
  const headers = hapusCol === -1 ? allHeaders : allHeaders.filter((_, i) => i !== hapusCol);
  const flagged = [];
  const visibleRows = [];
  let hiddenRows = 0;
  // t_bank_soal is add-or-update only, so sending hidden rows is harmless and
  // makes "set status_aktif = 0, then hide the row" actually retire a question.
  // Other tables are replaced in D1, where a hidden row is left out on purpose.
  const sendHidden = tableName === "t_bank_soal";
  // A question without a status is inactive: an empty cell is sent as 0.
  const statusCol = headers.indexOf("status_aktif");
  // Locked Paket Tryout columns are always sent with their fixed value.
  const lockedCols = tableName === "t_blueprint_ujian"
    ? Object.keys(BLUEPRINT_LOCKED_).map((h) => [headers.indexOf(h), BLUEPRINT_LOCKED_[h]]).filter(([c]) => c !== -1)
    : [];
  let keylessRows = 0;

  // Start from index 1 (skip headers)
  for (let i = 1; i < allRowData.length; i++) {
    const meta = rowMetadata[i] || {};
    // Check if row is hidden by user or filter
    if (!sendHidden && (meta.hiddenByUser || meta.hiddenByFilter)) {
      if (allRowData[i].values && allRowData[i].values.some((c) => c.effectiveValue)) hiddenRows++;
    } else {
      let rowValues = extractValues(allRowData[i], i + 1);
      if (hapusCol !== -1) {
        const mark = rowValues[hapusCol];
        rowValues = rowValues.filter((_, c) => c !== hapusCol);
        if (mark === true || String(mark).trim() === "1" || String(mark).toUpperCase() === "TRUE") {
          const k = String(rowValues[0] ?? "").trim();
          if (k !== "") flagged.push({ key: k, row: i + 1 });
          // keepFlagged: ticked rows that tryout history uses stay in the data (they are not deleted).
          if (!(keepFlagged && keepFlagged.indexOf(k) !== -1)) continue;
        }
      }
      // Ensure row has same length as headers (pad with empty strings if needed)
      const paddedRow = headers.map((_, colIndex) =>
        rowValues[colIndex] !== undefined ? rowValues[colIndex] : "",
      );

      // Only add if the row is not completely empty. The empty-status default
      // runs after this check, so blank rows never turn into questions.
      // A row without its key (first column: id, id_jenis, id_paket...) is a
      // leftover, e.g. only status_aktif = 0. Sending it creates a blank row in the app.
      if (String(paddedRow[0]).trim() === "") {
        if (paddedRow.some((val) => val !== "")) keylessRows++;
      } else if (paddedRow.some((val) => val !== "")) {
        if (tableName === "t_bank_soal" && statusCol !== -1 && paddedRow[statusCol] === "") paddedRow[statusCol] = 0;
        lockedCols.forEach(([c, v]) => (paddedRow[c] = String(v)));
        visibleRows.push(paddedRow);
      }
    }
  }

  return {
    headers: headers,
    rows: visibleRows,
    hiddenRows: hiddenRows,
    keylessRows: keylessRows,
    flagged: flagged,
    diff: diffWithD1_(tableName, headers, visibleRows),
  };
}

/**
 * Compares sheet rows with D1, matching rows on the first column (id, id_jenis,
 * id_paket...). Lets the export confirmation say what will actually change.
 */
function diffWithD1_(tableName, headers, rows) {
  const norm = (v) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "1" : "0") : String(v).trim());
  const key = headers[0];
  const d1 = new Map();
  for (let offset = 0; ; ) {
    const res = importFromD1(tableName, offset, 500);
    const batch = (res && res.result) || [];
    batch.forEach((r) => d1.set(norm(r[key]), r));
    offset += batch.length;
    if (!batch.length || offset >= (res.total || 0)) break;
  }
  let added = 0;
  let changed = 0;
  const seen = new Set();
  // What differs, for the messages: up to 5 rows, 3 columns each, values cut short.
  const changes = [];
  // Every new or changed row (up to 300), so a person can pick which questions to send.
  const pending = [];
  const cut = (v) => (v.length > 60 ? v.slice(0, 57) + "..." : v);
  const textCol = headers.indexOf("soal") !== -1 ? headers.indexOf("soal") : 1;
  const label = (row) => cut(norm(row[textCol]).replace(/<svg[\s\S]*?<\/svg>/gi, " [gambar] ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
  rows.forEach((row) => {
    const k = norm(row[0]);
    seen.add(k);
    const old = d1.get(k);
    if (!old) {
      if (pending.length < 300) pending.push({ key: k, kind: "baru", label: label(row) });
      return added++;
    }
    const cols = headers.filter((h, i) => norm(row[i]) !== norm(old[h]));
    if (!cols.length) return;
    changed++;
    if (pending.length < 300) pending.push({ key: k, kind: "berubah", label: label(row), cols: cols });
    if (changes.length < 5) {
      changes.push({
        key: k,
        cols: cols.slice(0, 3).map((h) => ({ col: h, sheet: cut(norm(row[headers.indexOf(h)])), app: cut(norm(old[h])), missingInApp: !(h in old) })),
      });
    }
  });
  let onlyInD1 = 0;
  d1.forEach((_, k) => { if (!seen.has(k)) onlyInD1++; });
  return { key: key, added: added, changed: changed, unchanged: rows.length - added - changed, onlyInD1: onlyInD1, changes: changes, pending: pending };
}

/** The export data limited to the given keys (first column), e.g. selected question ids. */
function onlyRows_(data, keys) {
  const want = new Set((keys || []).map((k) => String(k).trim()));
  return Object.assign({}, data, {
    rows: data.rows.filter((r) => want.has(String(r[0]).trim())),
    _allRows: data._allRows || data.rows,
    _partialIds: Array.from(want),
  });
}

/**
 * Exports a chunk of data to D1.
 * @param {string} tableName
 * @param {string} action
 * @param {Array} headers
 * @param {Array} rows
 * @param {boolean} isFirstChunk
 */
function writeChunkToD1(tableName, action, headers, rows, isFirstChunk) {
  if (isFirstChunk && (tableName === "t_bank_soal" || tableName === "t_blueprint_ujian")) {
    const data = getSheetDataForExport(tableName);
    assertExportAllowed_(tableName, data, [tableName]);
  }
  return exportToD1(action, tableName, headers, rows, isFirstChunk);
}
