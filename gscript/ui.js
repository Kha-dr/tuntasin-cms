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
 * Saves Worker credentials from the sidebar UI.
 *
 * @param {string} workerUrl - The base URL of the Cloudflare Worker
 * @param {string} tokenKey - The Bearer Token Key obtained from OTP login
 */
function uiSetupCredentials(workerUrl, tokenKey) {
  // Remove trailing slash if present
  if (workerUrl.endsWith('/')) {
    workerUrl = workerUrl.slice(0, -1);
  }
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperties({
    'WORKER_URL': workerUrl,
    'TOKEN_KEY': tokenKey
  });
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
 * Wrapper function for UI to write to D1.
 *
 * @param {string} tableName - The name of the table in D1 to write to.
 */
function uiWriteToD1(tableName) {
  return writeFromSheetToD1(tableName);
}
