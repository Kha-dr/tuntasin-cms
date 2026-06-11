/**
 * Creates a custom menu in Google Sheets when the spreadsheet opens.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Cloudflare D1')
    .addItem('Open Sidebar', 'showSidebar')
    .addToUi();
}

/**
 * Opens the sidebar UI.
 */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('sidebar')
      .setTitle('Cloudflare D1 Integration')
      .setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Cloudflare D1 Credentials Configuration
 * Run setupCredentials() once to store your credentials securely.
 */
function setupCredentials() {
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperties({
    'CF_ACCOUNT_ID': 'YOUR_ACCOUNT_ID_HERE',
    'CF_DATABASE_ID': 'YOUR_DATABASE_ID_HERE',
    'CF_API_TOKEN': 'YOUR_API_TOKEN_HERE'
  });
}

/**
 * Saves Cloudflare credentials from the sidebar UI.
 *
 * @param {string} accountId - Cloudflare Account ID
 * @param {string} databaseId - D1 Database ID
 * @param {string} apiToken - Cloudflare API Token
 */
function uiSetupCredentials(accountId, databaseId, apiToken) {
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperties({
    'CF_ACCOUNT_ID': accountId,
    'CF_DATABASE_ID': databaseId,
    'CF_API_TOKEN': apiToken
  });
}

/**
 * Executes a SQL query against a Cloudflare D1 database.
 *
 * @param {string} sql - The SQL query to execute.
 * @param {Array} params - Array of parameters to bind to the query.
 * @returns {Object} The JSON response from the Cloudflare API.
 */
function queryD1(sql, params = []) {
  const scriptProperties = PropertiesService.getScriptProperties();
  const accountId = scriptProperties.getProperty('CF_ACCOUNT_ID');
  const databaseId = scriptProperties.getProperty('CF_DATABASE_ID');
  const apiToken = scriptProperties.getProperty('CF_API_TOKEN');

  if (!accountId || !databaseId || !apiToken) {
    throw new Error('Missing Cloudflare D1 credentials. Please run setupCredentials() first with your details.');
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`;

  const payload = {
    sql: sql,
    params: params
  };

  const options = {
    method: 'post',
    headers: {
      'Authorization': `Bearer ${apiToken}`,
      'Content-Type': 'application/json'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(url, options);
  const jsonResponse = JSON.parse(response.getContentText());

  if (!jsonResponse.success) {
    Logger.log('D1 Query Error: ' + JSON.stringify(jsonResponse.errors));
    throw new Error('D1 Query Failed: ' + jsonResponse.errors[0].message);
  }

  return jsonResponse.result[0];
}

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
 * Wrapper function for UI to read from D1.
 *
 * @param {string} tableName - The name of the table in D1 to read from.
 */
function uiReadFromD1(tableName) {
  readFromD1ToSheet(tableName);
  return 'Success';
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

/**
 * Wrapper function for UI to write to D1.
 *
 * @param {string} tableName - The name of the table in D1 to write to.
 */
function uiWriteToD1(tableName) {
  return writeFromSheetToD1(tableName);
}
