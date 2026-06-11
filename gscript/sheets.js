/**
 * Maps database table names to Google Sheet names.
 */
const TABLE_TO_SHEET_MAP = {
  t_bank_soal: "t_bank_soal",
  t_blueprint_ujian: "t_blueprint_ujian",
  t_paket_ujian: "t_paket_ujian",
  t_feedback_soal: "t_feedback_soal",
  t_log_transaksi: "rekap_pembayaran",
};

/**
 * Reads data from a D1 table and writes it to its corresponding sheet.
 *
 * @param {string} tableName - The name of the table in D1 to read from.
 */
function readFromD1ToSheet(tableName) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  const result = importFromD1(tableName);

  if (result && result.result && result.result.length > 0) {
    const data = result.result;

    // Clear existing data
    sheet.clear();

    // Get headers
    const headers = Object.keys(data[0]);

    // Get rows
    const rows = data.map((row) => {
      return headers.map((header) => row[header]);
    });

    // Combine headers and rows
    const fullData = [headers, ...rows];

    // Write data to sheet starting from row 1
    sheet.getRange(1, 1, fullData.length, headers.length).setValues(fullData);
    Logger.log(
      `Successfully imported ${rows.length} rows from D1 table '${tableName}' to sheet '${sheetName}'.`,
    );
  } else {
    Logger.log(`No data found in D1 table '${tableName}'.`);
  }
}

/**
 * Reads data from a sheet and exports it to a D1 table.
 *
 * @param {string} tableName - The name of the table in D1 to write to.
 * @param {string} action - 'replace' or 'insert'
 */
function writeFromSheetToD1(tableName, action) {
  const sheetName = TABLE_TO_SHEET_MAP[tableName];
  if (!sheetName) throw new Error(`Mapping not found for table: ${tableName}`);

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet not found: ${sheetName}`);

  const dataRange = sheet.getDataRange();
  const data = dataRange.getValues();

  if (data.length <= 1) {
    Logger.log(`No data to export for ${tableName} (only headers found).`);
    return `No data for ${tableName}`;
  }

  const headers = data[0];
  const rows = data.slice(1);

  // Send to Worker for batch processing
  const result = exportToD1(action, tableName, headers, rows);

  Logger.log(
    `Successfully exported data to D1 table '${tableName}' using action '${action}'.`,
  );
  return `Exported to ${tableName} (${action})`;
}
