/**
 * Creates a custom menu in Google Sheets when the spreadsheet opens.
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("TuntasIn")
    .addItem("D1 Sync (Export / Import)", "showSidebar")
    .addItem("Review soal baru", "showReviewDialog")
    .addItem("Cek kesehatan sekarang", "runHealthCheckNow")
    .addSeparator()
    .addItem("Setup / Format Sheets", "setupSheets")
    .addItem("Aktifkan cek harian (email)", "enableDailyHealthCheck")
    .addItem("Matikan cek harian", "disableDailyHealthCheck")
    .addItem("Rotate Access Code", "rotateAccessCode")
    .addToUi();
  try {
    refreshAgentPrompt_();
  } catch (err) {
    // Viewers can't write; the menu must still load.
  }
}

/**
 * Opens the sidebar UI.
 */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("TuntasIn D1 Sync")
    .setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}
