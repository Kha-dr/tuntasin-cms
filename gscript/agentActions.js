/**
 * Webhook actions for the AI agent (cli/sheet.mjs): approve, retire, preview,
 * export, doctor. Each is the same thing a human does from the TuntasIn menu,
 * limited to the question and exam tabs, and logged in log_perubahan.
 */

// Tabs the agent may export. Prices, promos, blogs etc. stay human-only.
const AGENT_EXPORT_TABLES = ["t_bank_soal", "t_blueprint_ujian"];
const EXPORT_CHUNK_SIZE = 250;

function agentAction_(body) {
  switch (body.action) {
    case "approve":
      return { ok: true, approved: approveQuestions(idList_(body.ids)) };
    case "retire":
      return { ok: true, retired: withLock_(() => retireQuestions_(idList_(body.ids))) };
    case "activateExam":
      return { ok: true, activated: withLock_(() => setExamActive_(idList_(body.ids))) };
    case "preview":
      return { ok: true, tables: agentTables_(body.tables).map((t) => previewTable_(t, body.ids)) };
    case "export":
      return { ok: true, tables: withLock_(() => agentTables_(body.tables).map((t) => exportTable_(t, body.ids))) };
    case "deleteOrphans":
      return { ok: true, deleted: idList_(body.ids).map((id) => ({ id: id, sections: deleteOrphanSections(id) })) };
    case "doctor":
      return doctor_();
    default:
      return null;
  }
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function idList_(ids) {
  if (!Array.isArray(ids) || !ids.length) throw new Error("ids must be a non-empty array");
  if (ids.length > WEBHOOK_MAX_ROWS) throw new Error(`Max ${WEBHOOK_MAX_ROWS} ids per request`);
  return ids.map((x) => String(x).trim());
}

function agentTables_(tables) {
  const list = Array.isArray(tables) && tables.length ? tables : AGENT_EXPORT_TABLES;
  list.forEach((t) => {
    if (!AGENT_EXPORT_TABLES.includes(t)) throw new Error(`The AI cannot export "${t}". Use Kirim ke aplikasi in the sheet.`);
  });
  return list;
}

/** Sets status_aktif on rows found by keyCol; returns the keys changed. */
function setStatus_(sheetName, keyCol, keys, value, note, hide) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getTab_(ss, sheetName);
  const last = lastDataRow_(sheet);
  const values = sheet.getRange(1, 1, last, sheet.getLastColumn()).getValues();
  const headers = values[0].map(String);
  const keyIdx = headers.indexOf(keyCol);
  const statusIdx = headers.indexOf("status_aktif");
  const rowOf = new Map();
  for (let r = 1; r < values.length; r++) rowOf.set(String(values[r][keyIdx]).trim(), r);
  const unknown = keys.filter((k) => !rowOf.has(k));
  if (unknown.length) throw new Error(`${sheetName}: no row with ${keyCol} ${unknown.join(", ")}. Nothing was changed.`);

  const now = new Date();
  const logRows = [];
  const done = [];
  keys.forEach((k) => {
    const r = rowOf.get(k);
    const before = String(values[r][statusIdx]).trim();
    if (before !== String(value)) {
      sheet.getRange(r + 1, statusIdx + 1).setValue(value);
      logRows.push([now, sheetName, JSON.stringify({ [keyCol]: values[r][keyIdx] }), "status_aktif", before, `${value} (${note})`]);
      done.push(k);
    }
    if (hide) sheet.hideRows(r + 1);
  });
  if (logRows.length) {
    const log = changeLogSheet_(ss);
    log.getRange(log.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
  }
  SpreadsheetApp.flush();
  return done;
}

// Retired questions stay in the sheet (past tryouts point to their id), hidden and inactive.
function retireQuestions_(ids, note) {
  return setStatus_("t_bank_soal", "id", ids, 0, note || "retired by AI", true);
}

function setExamActive_(ids) {
  // Same check as the Atur Paket Tryout form: nothing is switched on if any paket is short.
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const rules = readTable_(getTab_(ss, "rule_komposisi__t_blueprint_ujian")).rows;
  const problems = [];
  ids.forEach((id) => {
    const sections = rules.filter((r) => String(r.id_jenis).trim() === id);
    shortSections_(ss, sections).forEach((m) => problems.push(`${id}: ${m}`));
  });
  if (problems.length) throw new Error(`Cannot activate. ${problems.join("; ")}. Write and approve the missing questions first.`);
  return setStatus_("t_blueprint_ujian", "id_jenis", ids, 1, "activated by AI", false);
}

function previewTable_(table, ids) {
  const data = getSheetDataForExport(table);
  if (table === "t_bank_soal" && ids && ids.length) {
    const want = ids.map(String);
    const d = data.diff;
    const pending = (d.pending || []).filter((p) => want.indexOf(p.key) !== -1);
    const diff = Object.assign({}, d, { pending: pending, added: pending.filter((p) => p.kind === "baru").length, changed: pending.filter((p) => p.kind === "berubah").length, changes: (d.changes || []).filter((c) => want.indexOf(c.key) !== -1), selected: want.length });
    return { table: table, rows: want.length, hiddenRows: 0, diff: diff, blocked: "" };
  }
  return { table: table, rows: data.rows.length, hiddenRows: data.hiddenRows || 0, diff: data.diff, blocked: exportBlockReason_(table, data) };
}

// Same guards as the sidebar, but stricter: the AI never deletes rows from D1.
function exportBlockReason_(table, data) {
  if (!data.rows.length) return "tab is empty";
  if (table === "t_bank_soal") return "";
  if (data.hiddenRows) return `${data.hiddenRows} rows are hidden by a filter and would be deleted from the app. Clear the filter first.`;
  if (data.diff && data.diff.onlyInD1) return `${data.diff.onlyInD1} rows exist only in the app and would be deleted. A human must export this from the sheet.`;
  return "";
}

function exportTable_(table, ids) {
  let data = getSheetDataForExport(table);
  const blocked = exportBlockReason_(table, data);
  if (blocked) return { table: table, sent: 0, error: blocked };
  const picked = table === "t_bank_soal" && ids && ids.length;
  if (picked) data = onlyRows_(data, ids);
  sendTable_(table, data, picked ? `oleh AI (${data.rows.length} soal dipilih)` : "oleh AI");
  return { table: table, sent: data.rows.length, diff: data.diff };
}

/** Everything the agent needs to troubleshoot in one call. */
function doctor_() {
  const props = PropertiesService.getScriptProperties();
  const out = { ok: true, worker: { url: props.getProperty("WORKER_URL") || "" } };
  try {
    fetchWorker("/export", { table: "CHECK_AUTH" });
    out.worker.status = "ok";
  } catch (e) {
    const auth = e.message.indexOf("AUTH_FAILED") === 0;
    out.worker.status = e.message === "NOT_CONFIGURED" ? "not configured" : auth ? "access rejected" : "ok";
    if (auth) out.worker.help = authHelp_(e.message);
    // Any other error came from the Worker itself, so auth passed.
  }
  try {
    out.health = findHealthIssues_();
  } catch (e) {
    out.health = { error: e.message };
  }
  if (out.worker.status === "ok") {
    out.tables = AGENT_EXPORT_TABLES.map((t) => {
      try {
        return previewTable_(t);
      } catch (e) {
        return { table: t, error: e.message };
      }
    });
  }
  const triggers = ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction());
  out.dailyCheck = triggers.indexOf("dailyHealthCheck") !== -1;
  out.openPopup = triggers.indexOf("onOpenInstalled") !== -1;
  return out;
}
