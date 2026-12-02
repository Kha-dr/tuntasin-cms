/**
 * The TuntasIn side panel (follows the active tab and row, shows the tools for
 * that tab) and the welcome pop-up shown when the sheet opens. Both list the
 * same tasks; the TuntasIn menu is the backup.
 */

function showPanel() {
  ensureOpenTrigger_();
  const html = HtmlService.createHtmlOutputFromFile("panelSidebar").setTitle("TuntasIn");
  SpreadsheetApp.getUi().showSidebar(html);
}

// Opening the panel or pop-up from the menu also installs the open trigger,
// so it works without running Setup first. Silent: the panel matters more.
function ensureOpenTrigger_() {
  try {
    installOpenTrigger_(SpreadsheetApp.getActiveSpreadsheet());
  } catch (e) {}
}

function showWelcome_(auto) {
  const t = HtmlService.createTemplateFromFile("welcome");
  t.auto = jsonForHtml_(!!auto);
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(720).setHeight(600), "TuntasIn");
}

/** Menu: TuntasIn -> Minta bantuan AI (always shows, even if hidden on open). */
function showWelcome() {
  ensureOpenTrigger_();
  showWelcome_(false);
}

// Installable open trigger (Setup installs it): a simple onOpen may not open
// sidebars or dialogs. The panel goes first so it is there when the pop-up closes.
function onOpenInstalled() {
  try {
    showPanel();
  } catch (e) {}
  try {
    showWelcome_(true);
  } catch (e) {}
}

function installOpenTrigger_(ss) {
  const exists = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === "onOpenInstalled");
  if (exists) return "already installed";
  ScriptApp.newTrigger("onOpenInstalled").forSpreadsheet(ss).onOpen().create();
  return "installed";
}

// Per person: runs from the dialog, so it is the viewer's own setting.
function welcomeHidden() {
  return PropertiesService.getUserProperties().getProperty("HIDE_WELCOME") === "1";
}

function setWelcomeHidden(hidden) {
  PropertiesService.getUserProperties().setProperty("HIDE_WELCOME", hidden ? "1" : "0");
}

function getAgentPromptText() {
  return agentPrompt_();
}

// Each tool: the tab it belongs to, and the dialog that opens there (if any).
const TOOLS = {
  ai: { sheet: null, open: () => showWelcome() },
  soal: { sheet: "t_bank_soal", open: () => showQuestionSearch() },
  paket: { sheet: "t_blueprint_ujian", open: () => showExamDialog() },
  sales: { sheet: "t_paket_ujian", open: () => showSalesDialog() },
  rules: { sheet: "t_archetype_rules", open: () => showRulesDialog() },
  blog: { sheet: "t_blogs", open: null },
  support: { sheet: null, open: () => showSupportDialog() },
  kirim: { sheet: null, open: () => showPublishDialog() },
};

/** Jumps to the tool's tab, then opens its dialog. Returns true when a dialog opened. */
function openTool(key) {
  const t = TOOLS[key];
  if (!t) throw new Error(`Tool tidak dikenal: ${key}`);
  if (t.sheet) goToSheet(t.sheet);
  if (t.open) t.open();
  return !!t.open;
}

function goToSheet(name) {
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), name);
  if (!sh) throw new Error(`Tab ${name} tidak ada.`);
  sh.activate();
}

/** Polled by the panel: active tab, row, and what that row holds. */
function getPanelContext() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const name = tabKey_(sh.getName());
  const row = sh.getActiveRange().getRow();
  const out = { sheet: name, row: row };
  const colIndex = sh.getActiveRange().getColumn();
  out.col = String(sh.getRange(1, colIndex).getValue()).trim();
  if (row < 2 || row > lastDataRow_(sh)) return out;
  const width = sh.getLastColumn();
  const headers = sh.getRange(1, 1, 1, width).getValues()[0].map(String);
  const values = sh.getRange(row, 1, 1, width).getValues()[0];
  const get = (h) => (headers.indexOf(h) === -1 ? "" : String(values[headers.indexOf(h)]).trim());
  // Dates stay Date objects so the description can format them.
  const raw = (h) => {
    const v = headers.indexOf(h) === -1 ? "" : values[headers.indexOf(h)];
    return v instanceof Date ? v : String(v).trim();
  };
  const snip = (t) => t.replace(/<svg[\s\S]*?<\/svg>/gi, " [gambar] ").replace(/<[^>]*>/g, " ").replace(/[#*_`$>]/g, "").replace(/\s+/g, " ").trim().slice(0, 140);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (name === "t_bank_soal" && get("id")) {
    out.item = { id: get("id"), kategori: get("kategori"), snippet: snip(get("soal")), state: soalState_(get("status_aktif"), sh.isRowHiddenByUser(row)) };
  } else if (name === "t_blueprint_ujian" || name === "rule_komposisi__t_blueprint_ujian") {
    if (get("id_jenis")) out.item = { id: get("id_jenis"), nama: get("nama_ujian"), desc: describeRow_(name, raw, ss) };
  } else if (name === "t_blogs" && get("id_blog")) {
    out.item = { id: get("id_blog"), judul: get("judul") };
  } else if (name === "t_feedback_soal" && get("id_soal")) {
    out.item = { id: get("id_soal"), desc: describeRow_(name, raw, ss) };
  } else if (name === "akun_mencurigakan" && get("email")) {
    out.item = { email: get("email"), nama: get("nama"), frozen: get("dibekukan") === "1" };
  } else if (["t_paket_ujian", "t_promo", "t_referral_config", "t_archetype_rules", "t_insight_rules"].indexOf(name) !== -1) {
    out.item = { desc: describeRow_(name, raw, ss), nama: get("nama_paket"), kode: get("kode_promo") };
  }
  return out;
}

/**
 * Panel, Akun Mencurigakan: freezes or unfreezes the account on this row in the app,
 * then updates the row and the change log. Humans only (not in the AI webhook).
 */
function setAccountFrozenAtRow(row, frozen) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getTab_(ss, "akun_mencurigakan");
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const email = String(sh.getRange(row, headers.indexOf("email") + 1).getValue()).trim();
  if (!email) throw new Error("Baris ini bukan akun.");
  setAccountFrozen_(email, frozen);
  const col = headers.indexOf("dibekukan") + 1;
  const before = col ? sh.getRange(row, col).getValue() : "";
  if (col) sh.getRange(row, col).setValue(frozen ? 1 : 0);
  changeLogSheet_(ss).appendRow([new Date(), "akun_mencurigakan", email, "dibekukan", before, frozen ? 1 : 0]);
  return { email: email, frozen: !!frozen };
}

/** Panel: the question on this row, retired or approved in one click. */
function setQuestionStateAtRow(row, action) {
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), SOAL_SHEET);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const id = String(sh.getRange(row, headers.indexOf("id") + 1).getValue()).trim();
  if (!id) throw new Error("Baris ini bukan soal.");
  if (action === "approve") return approveQuestions([id]);
  if (action === "retire") return retireQuestionIds([id]);
  if (action === "restore") return restoreQuestionIds([id]);
  throw new Error(`Aksi tidak dikenal: ${action}`);
}

function showExamDialogFor(id) {
  showExamDialog_(id);
}

function previewBlogAtRow(row) {
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), "t_blogs");
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const values = sh.getRange(row, 1, 1, headers.length).getValues()[0];
  const t = HtmlService.createTemplateFromFile("blogPreview");
  t.post = jsonForHtml_({ judul: values[headers.indexOf("judul")], konten: values[headers.indexOf("konten_markdown")] });
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(860).setHeight(680), "Pratinjau tulisan");
}

/** From a tab's panel: pulls that tab's data from the app (reports or sales). */
function importReports(table) {
  const all = [
    { id: "t_feedback_soal", label: "Laporan pengguna" },
    { id: "t_log_transaksi", label: "Penjualan" },
    { id: "rekap_akun", label: "Akun mencurigakan" },
  ];
  const tables = all.filter((t) => t.id === table);
  if (!tables.length) throw new Error(`Tidak bisa mengambil ${table}.`);
  return tables.map((t) => {
    try {
      let offset = 0;
      let total = 0;
      let first = true;
      do {
        const res = readChunkFromD1ToSheet(t.id, offset, 500, first);
        total = res.total || 0;
        offset += res.count;
        first = false;
        if (!res.count) break;
      } while (offset < total);
      return { label: t.label, ok: true, text: `${offset} baris diambil` };
    } catch (e) {
      return { label: t.label, ok: false, text: friendlyError_(e) };
    }
  });
}

/** Panel, Penjualan: triggers stale PENDING payment reconciliation without D1 pruning. */
function runPendingReconcile() {
  try {
    const res = triggerPendingReconcile_("reconcile_only");
    const r = (res && res.result && res.result.reconcile) || {};
    const summary = `${r.checked || 0} dicek, ${r.activated || 0} diaktifkan, ${r.expired || 0} kedaluwarsa, ${r.stillPending || 0} masih pending${r.mismatches ? `, ${r.mismatches} selisih nominal` : ""}${r.skippedOffline ? `, ${r.skippedOffline} dilewati` : ""}${r.errors ? `, ${r.errors} gagal` : ""}`;
    try {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      if (ss) changeLogSheet_(ss).appendRow([new Date(), "rekap_pembayaran", "-", "reconcile_pending", "", summary]);
    } catch (ignore) {}
    return [{ label: "Rekonsiliasi Pembayaran Pending", ok: true, text: summary }];
  } catch (e) {
    return [{ label: "Rekonsiliasi Pembayaran Pending", ok: false, text: friendlyError_(e) }];
  }
}

/** Panel (Blog tab): stores one image in the app's image storage and returns its public URL. */
function uploadBlogImage(name, contentType, base64) {
  try {
    const res = fetchWorker("/upload-image", { name: name, contentType: contentType, base64: base64 });
    if (!res || !res.url) throw new Error((res && res.error) || "Server tidak mengirim alamat gambar.");
    changeLogSheet_(SpreadsheetApp.getActiveSpreadsheet()).appendRow([new Date(), "t_blogs", "-", "unggah gambar", "", res.url]);
    return res.url;
  } catch (e) {
    throw new Error(friendlyError_(e).replace(/^Worker Request Failed: /, ""));
  }
}

// ---- Support: tickets, compensation, payment reconcile (supportDialog.html).

function showSupportDialog() {
  const t = HtmlService.createTemplateFromFile("supportDialog");
  t.prefill = jsonForHtml_(getSupportPrefill());
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(900).setHeight(680), "Support");
}

/** Email / order id from the selected row (Akun Mencurigakan, Rekap Penjualan, or any tab with those columns). */
function getSupportPrefill() {
  try {
    const sh = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
    const row = sh.getActiveRange().getRow();
    if (row < 2) return {};
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map((h) => String(h).trim());
    const values = sh.getRange(row, 1, 1, headers.length).getValues()[0];
    const get = (name) => (headers.indexOf(name) === -1 ? "" : String(values[headers.indexOf(name)] || "").trim());
    return { email: get("email"), orderId: get("order_id") };
  } catch (e) {
    return {};
  }
}

/** Runs one support call and logs it (also when it fails) in Log Perubahan. */
function supportRun_(action, key, detail, fn) {
  const log = changeLogSheet_(SpreadsheetApp.getActiveSpreadsheet());
  try {
    const res = fn();
    log.appendRow([new Date(), "support", key, action, "", detail]);
    return res.result;
  } catch (e) {
    const msg = friendlyError_(e).replace(/^Worker Request Failed: /, "");
    log.appendRow([new Date(), "support", key, `${action} gagal`, "", `${detail} | ${msg}`]);
    throw new Error(msg);
  }
}

/** Support → Cek Akun: freezes or unfreezes by email; keeps the Akun Mencurigakan row in step. */
function setAccountFrozenByEmail(email, frozen) {
  email = String(email || "").trim().toLowerCase();
  if (!email) throw new Error("Email kosong.");
  return supportRun_(frozen ? "bekukan akun" : "aktifkan akun", email, "", () => {
    setAccountFrozen_(email, frozen);
    const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), "akun_mencurigakan");
    if (sh && lastDataRow_(sh) >= 2) {
      const t = readTable_(sh);
      const row = t.rows.find((r) => String(r.email).trim().toLowerCase() === email);
      const col = t.headers.indexOf("dibekukan");
      if (row && col !== -1) sh.getRange(row._row, col + 1).setValue(frozen ? 1 : 0);
    }
    return { result: { email: email, frozen: !!frozen } };
  });
}

/** Cek Akun: reads the account's data. Nothing is changed or sent. */
function runSupportIntake(ticket) {
  try {
    return supportIntake_(ticket).result;
  } catch (e) {
    throw new Error(friendlyError_(e).replace(/^Worker Request Failed: /, ""));
  }
}

function runSupportCompensate(p) {
  const what = [p.addQuota ? `+${p.addQuota} kuota` : "", p.addDays ? `+${p.addDays} hari` : "", p.addHours ? `+${p.addHours} jam` : ""].filter(Boolean).join(", ");
  return supportRun_("kompensasi", p.email || "-", `${what} | ${p.reason || ""}${p.orderId ? ` | ${p.orderId}` : ""}`, () => supportCompensate_(p));
}

/** Rekap Penjualan panel: today / 7 days / this month vs before, top paket and promo, stuck PENDING (read-only). */
function getSalesSummary() {
  try {
    return fetchWorker("/export", { table: "ringkasan_penjualan" }).result;
  } catch (e) {
    throw new Error(friendlyError_(e).replace(/^Worker Request Failed: /, ""));
  }
}
