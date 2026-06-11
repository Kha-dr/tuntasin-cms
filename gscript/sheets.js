/**
 * Reads data from a D1 table and writes it to the active sheet.
 *
 * @param {string} tableName - The name of the table in D1 to read from.
 */
function readFromD1ToSheet(tableName = 'my_table') {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();

  const sql = `SELECT * FROM ${tableName}`;
  const result = queryD1(sql);

  if (result && result.results && result.results.length > 0) {
    const data = result.results;

    // Clear existing data
    sheet.clear();

    // Get headers
    const headers = Object.keys(data[0]);
    sheet.appendRow(headers);

    // Get rows
    const rows = data.map(row => {
      return headers.map(header => row[header]);
    });

    // Write data to sheet
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    Logger.log(`Successfully imported ${rows.length} rows from D1 table '${tableName}'.`);
  } else {
    Logger.log(`No data found in D1 table '${tableName}'.`);
  }
}

/**
 * Reads data from the active sheet and inserts it into a D1 table.
 * Assumes the first row contains column headers that match the D1 table columns.
 *
 * @param {string} tableName - The name of the table in D1 to write to.
 */
function writeFromSheetToD1(tableName = 'my_table') {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const dataRange = sheet.getDataRange();
  const data = dataRange.getValues();

  if (data.length <= 1) {
    Logger.log('No data to export (only headers found).');
    return;
  }

  const headers = data[0];
  const rows = data.slice(1);

  // Construct parameterized INSERT query
  const placeholders = headers.map(() => '?').join(', ');
  const columns = headers.join(', ');
  const sql = `INSERT INTO ${tableName} (${columns}) VALUES (${placeholders})`;

  let successCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const params = rows[i];
    try {
      queryD1(sql, params);
      successCount++;
    } catch (e) {
      Logger.log(`Error inserting row ${i + 2}: ${e.message}`);
    }
  }

  Logger.log(`Successfully exported ${successCount} out of ${rows.length} rows to D1 table '${tableName}'.`);
  return `Exported ${successCount}/${rows.length} rows`;
}
