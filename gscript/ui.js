/**
 * Creates a custom menu in Google Sheets when the spreadsheet opens.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Tryout DB")
    .addItem("Open Sidebar", "showSidebar")
    .addToUi();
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
