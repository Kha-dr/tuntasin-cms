/**
 * TuntasIn menu: the backup way in. The main way in is the side panel and the
 * welcome pop-up (panel.js), which list the same tasks in the same order.
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("TuntasIn")
    .addItem("Buka panel TuntasIn", "showPanel")
    .addItem("Tampilan besar ↗", "openCmsPage")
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

/** Menu: opens the full-page CMS in a new browser tab (a menu cannot open a link itself). */
function openCmsPage() {
  const url = getCmsPageUrl();
  if (!url) throw new Error("Tampilan besar belum dipasang. Developer menjalankan npm run sheet:deploy-ui.");
  const safe = url.replace(/"/g, "&quot;");
  const html = HtmlService.createHtmlOutput(
    `<p style="font:14px system-ui"><a href="${safe}" target="_blank" rel="noopener" id="go">Buka tampilan besar ↗</a></p>` +
      `<script>window.open("${safe}", "_blank"); google.script.host.close();</script>`
  ).setWidth(280).setHeight(80);
  SpreadsheetApp.getUi().showModelessDialog(html, "TuntasIn");
}

/** Opens the manual per-tab import/export sidebar. */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile("sidebar")
    .setTitle("Sinkron manual")
    .setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}
