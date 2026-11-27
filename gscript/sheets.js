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
  t_referral_config: "t_referral_config",
};

/**
 * Reads a chunk of data from D1 and writes it to the sheet using Sheets API.
 */
function readChunkFromD1ToSheet(tableName, offset, limit, isFirstChunk) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spreadsheetId = ss.getId();
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }

  if (isFirstChunk) {
    // Clear sheet using API
    Sheets.Spreadsheets.Values.clear({}, spreadsheetId, sheetName);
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
      rangeToWrite = `${sheetName}!A1`;
    } else {
      valuesToWrite = rows;
      // Get last row to append
      const lastRow = sheet.getLastRow();
      rangeToWrite = `${sheetName}!A${lastRow + 1}`;
    }

    // Write data using Sheets API
    Sheets.Spreadsheets.Values.update(
      { values: valuesToWrite },
      spreadsheetId,
      rangeToWrite,
      { valueInputOption: "USER_ENTERED" },
    );
  }

  return {
    total: result.total,
    count: result.result ? result.result.length : 0,
  };
}

/**
 * Gets data from a sheet to be exported, filtering out hidden rows using Sheets API.
 * @param {string} tableName
 * @returns {object} { headers: Array, rows: Array }
 */
function getSheetDataForExport(tableName) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const spreadsheetId = ss.getId();
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) throw new Error(`Sheet not found: ${sheetName}`);

  // Fetch row data (values) and metadata (visibility) using Sheets API
  const response = Sheets.Spreadsheets.get(spreadsheetId, {
    ranges: [sheetName],
    fields:
      "sheets(data(rowData(values/userEnteredValue,values/effectiveValue),rowMetadata(hiddenByFilter,hiddenByUser)))",
  });

  const sheetData = response.sheets[0].data[0];
  if (!sheetData || !sheetData.rowData || sheetData.rowData.length <= 1) {
    return { headers: [], rows: [] };
  }

  const allRowData = sheetData.rowData;
  const rowMetadata = sheetData.rowMetadata || [];

  // Helper to extract string values from API response
  const extractValues = (row) => {
    if (!row.values) return [];
    return row.values.map((cell) => {
      if (!cell.effectiveValue) return "";
      return cell.effectiveValue.stringValue !== undefined
        ? cell.effectiveValue.stringValue
        : cell.effectiveValue.numberValue !== undefined
          ? cell.effectiveValue.numberValue
          : cell.effectiveValue.boolValue !== undefined
            ? cell.effectiveValue.boolValue
            : "";
    });
  };

  const headers = extractValues(allRowData[0]);
  const visibleRows = [];

  // Start from index 1 (skip headers)
  for (let i = 1; i < allRowData.length; i++) {
    const meta = rowMetadata[i] || {};
    // Check if row is hidden by user or filter
    if (!meta.hiddenByUser && !meta.hiddenByFilter) {
      const rowValues = extractValues(allRowData[i]);
      // Ensure row has same length as headers (pad with empty strings if needed)
      const paddedRow = headers.map((_, colIndex) =>
        rowValues[colIndex] !== undefined ? rowValues[colIndex] : "",
      );

      // Only add if the row is not completely empty
      if (paddedRow.some((val) => val !== "")) {
        visibleRows.push(paddedRow);
      }
    }
  }

  return {
    headers: headers,
    rows: visibleRows,
  };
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
  return exportToD1(action, tableName, headers, rows, isFirstChunk);
}
