/**
 * Full-page CMS (web app): the dialogs as the main area, the TuntasIn panel on the right.
 *
 * Served by a separate deployment that runs as the person opening it (see
 * cli/deploy-ui.mjs), so every edit is theirs and Google refuses people without access
 * to the sheet. doGet also checks that the person is an editor: the AI webhook
 * deployment (runs as the owner, open to anyone) answers the same URL shape, and must
 * not show the CMS to someone who only knows that URL.
 *
 * Views: soal, paket, sales, rules (the existing dialogs) and blog (blogView.html), each
 * loaded in an iframe of the shell.
 */
const WEB_VIEWS = {
  soal: { title: "Soal", file: "reviewDialog", vars: (p) => ({ opts: jsonForHtml_({ filter: p.focus ? "semua" : "auto", focusId: p.focus || null }) }) },
  paket: { title: "Paket Tryout", file: "examDialog", vars: (p) => ({ focus: jsonForHtml_(p.focus || null) }) },
  sales: { title: "Penjualan & Promo", file: "salesDialog", vars: (p) => ({ opts: jsonForHtml_({ kind: p.kind || "paket", focus: p.focus || null }) }) },
  rules: { title: "Aturan Profil & Insight", file: "rulesDialog", vars: (p) => ({ opts: jsonForHtml_({ kind: p.kind || "archetype", focus: p.focus || null }) }) },
  blog: { title: "Blog", file: "blogView" },
  edit: { title: "Edit soal", file: "questionForm", vars: (p) => ({ id: jsonForHtml_(p.focus ? Number(p.focus) || p.focus : null) }) },
  support: { title: "Support", file: "supportDialog", vars: (p) => ({ prefill: jsonForHtml_({ email: p.email || "", orderId: p.order || "", tab: p.tab || "" }) }) },
  kirim: { title: "Kirim ke aplikasi", file: "publishDialog", vars: () => ({ active: jsonForHtml_({ id: "t_bank_soal", label: "Bank Soal dan Paket Tryout (selalu dikirim bersama)." }) }) },
  panel: { title: "Panel", file: "panelSidebar" },
};

function webUi_(e) {
  const p = (e && e.parameter) || {};
  const who = webEditor_();
  if (!who) {
    return HtmlService.createHtmlOutput(
      '<p style="font:14px system-ui;padding:24px">Halaman ini hanya untuk editor sheet TuntasIn. Masuk dengan akun Google yang punya akses edit ke sheet, lalu buka lagi.</p>'
    ).setTitle("TuntasIn CMS");
  }
  const view = WEB_VIEWS[p.view];
  if (!view) {
    const t = HtmlService.createTemplateFromFile("webShell");
    t.url = ScriptApp.getService().getUrl();
    t.who = who;
    t.start = jsonForHtml_(WEB_VIEWS[p.open] && p.open !== "panel" ? p.open : "paket");
    return t.evaluate().setTitle("TuntasIn CMS").addMetaTag("viewport", "width=device-width, initial-scale=1");
  }
  let html;
  if (view.vars) {
    const t = HtmlService.createTemplateFromFile(view.file);
    const vars = view.vars(p);
    Object.keys(vars).forEach((k) => (t[k] = vars[k]));
    html = t.evaluate().getContent();
  } else {
    html = HtmlService.createHtmlOutputFromFile(view.file).getContent();
  }
  // Marks the page as running inside the web shell: no Close button (there is no
  // dialog to close), and the panel asks the shell to switch views instead of
  // opening a dialog in the sheet.
  // toShell: ask the page around this frame to switch views (dialogs cannot open
  // other dialogs here). .view max-width is lifted so previews use the full width.
  const marker =
    "<script>window.__WEB = true; window.toShell = function (view, focus) {" +
    " for (var w = window; w !== w.parent; ) { w = w.parent; w.postMessage({ tuntasinView: view, focus: focus == null ? null : String(focus) }, '*'); } };</script>" +
    "<style>#close{display:none!important} .view{max-width:none!important}</style>";
  return HtmlService.createHtmlOutput(marker + html)
    .setTitle(view.title)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Link for the sheet panel's "Buka layar penuh" (cmsPage.js, written by npm run sheet:deploy-ui). */
function getCmsPageUrl() {
  return typeof CMS_PAGE_URL === "string" ? CMS_PAGE_URL : "";
}

/** Blog view: every post in the Blog tab, newest first. */
function getBlogPosts() {
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), "t_blogs");
  if (!sh) return [];
  return readTable_(sh).rows
    .filter((r) => String(r.id_blog || "").trim())
    .map((r) => ({ _row: r._row, id_blog: String(r.id_blog), judul: String(r.judul || ""), timestamp: String(r.timestamp || "").slice(0, 10), konten_markdown: String(r.konten_markdown || "") }))
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
}

/**
 * Blog view: saves one post. row = sheet row to update, or null for a new post.
 * Checks the same things the app needs (address format, unique address, valid date).
 */
function saveBlogPost(row, post) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getTab_(ss, "t_blogs");
  if (!sh) throw new Error("Tab Blog belum ada. Jalankan Setup dulu.");
  const id = String(post.id_blog || "").trim();
  const judul = String(post.judul || "").trim();
  const ts = String(post.timestamp || "").trim();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) throw new Error("Alamat hanya huruf kecil, angka, dan tanda -, mis. strategi-tiu-2026.");
  if (!judul) throw new Error("Judul wajib diisi.");
  if (!/^\d{4}-\d{2}-\d{2}/.test(ts) || isNaN(Date.parse(ts))) throw new Error("Tanggal terbit harus valid, mis. 2026-12-01.");
  if (!String(post.konten_markdown || "").trim()) throw new Error("Isi tulisan masih kosong.");

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const table = readTable_(sh);
    const clash = table.rows.find((r) => String(r.id_blog).trim() === id && r._row !== row);
    if (clash) throw new Error(`Alamat "${id}" sudah dipakai tulisan di baris ${clash._row}.`);
    const values = { id_blog: id, judul: judul, timestamp: ts, konten_markdown: String(post.konten_markdown) };
    const target = row || lastDataRow_(sh) + 1;
    const log = changeLogSheet_(ss);
    table.headers.forEach((h, i) => {
      if (!(h in values)) return;
      const cell = sh.getRange(target, i + 1);
      const before = row ? String(cell.getValue()) : "";
      if (before === values[h]) return;
      cell.setValue(values[h]);
      log.appendRow([new Date(), "t_blogs", id, row ? h : "tulisan baru", before.slice(0, 200), String(values[h]).slice(0, 200)]);
    });
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return getBlogPosts();
}

/** The person's email when they can edit the sheet, else "". */
function webEditor_() {
  const email = String(Session.getActiveUser().getEmail() || "").toLowerCase();
  if (!email) return "";
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const owner = ss.getOwner();
    if (owner && owner.getEmail().toLowerCase() === email) return email;
    return ss.getEditors().some((u) => u.getEmail().toLowerCase() === email) ? email : "";
  } catch (err) {
    return ""; // no access to the sheet
  }
}
