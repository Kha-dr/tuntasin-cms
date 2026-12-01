/**
 * TuntasIn menu: the backup way in. The main way in is the side panel and the
 * welcome pop-up (panel.js), which list the same tasks in the same order.
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("TuntasIn")
    .addItem("Buka panel TuntasIn", "showPanel")
    .addItem("Minta bantuan AI", "showWelcome")
    .addSeparator()
    .addItem("View Soal", "showQuestionSearch")
    .addSeparator()
    .addItem("Atur Paket Tryout", "showExamDialog")
    .addItem("Penjualan & Promo", "showSalesDialog")
    .addItem("Aturan Profil & Insight", "showRulesDialog")
    .addSeparator()
    .addItem("Kirim ke aplikasi", "showPublishDialog")
    .addSubMenu(ui.createMenu("Pengaturan")
      .addItem("Setup / format sheet", "setupSheets")
      .addItem("Sinkron manual per tab", "showSidebar")
      .addItem("Cek kesehatan sekarang", "runHealthCheckNow")
      .addItem("Ganti kode akses AI", "rotateAccessCode"))
    .addToUi();
  try {
    showPanel();
  } catch (e) {}
}

/** Opens the manual per-tab import/export sidebar. */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("Sinkron manual")
    .setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}
