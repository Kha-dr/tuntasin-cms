/**
 * Creates a custom menu in Google Sheets when the spreadsheet opens.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Tryout DB")
    .addItem("Open Sidebar", "showSidebar")
    .addToUi();
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperties({
    WORKER_URL: "https://your-worker.workers.dev",
  });
}

/**
 * Opens the sidebar UI.
 */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("Manage Tryout DB")
    .setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Wrapper function for UI to import multiple tables.
 *
 * @param {Array<string>} tables - List of table names to import.
 */
function uiBulkImport(tables) {
  const results = [];
  tables.forEach((table) => {
    try {
      readFromD1ToSheet(table);
      results.push(`${table}: OK`);
    } catch (e) {
      results.push(`${table}: Error - ${e.message}`);
    }
  });
  return results.join("\n");
}

/**
 * Wrapper function for UI to export multiple tables.
 *
 * @param {Array<string>} tables - List of table names to export.
 */
function uiBulkExport(tables) {
  const results = [];
  tables.forEach((table) => {
    // Skip export for read-only table
    if (table === "t_log_transaksi") {
      results.push(`${table}: Skipped (Read-only)`);
      return;
    }

    // Determine action: t_bank_soal is 'insert', others are 'replace'
    const action = table === "t_bank_soal" ? "insert" : "replace";

    try {
      const res = writeFromSheetToD1(table, action);
      results.push(res);
    } catch (e) {
      results.push(`${table}: Error - ${e.message}`);
    }
  });
  return results.join("\n");
}
