/**
 * Webhook actions for the AI agent (cli/sheet.mjs): approve, retire, preview,
 * export, doctor. Each is the same thing a human does from the TuntasIn menu,
 * limited to the question and exam tabs, and logged in log_perubahan.
 */

// Tabs the agent may export (scoped edits only; never bulk-edit pricing/promos/status without explicit instruction).
const AGENT_EXPORT_TABLES = [
  "t_bank_soal",
  "t_blueprint_ujian",
  "t_paket_ujian",
  "t_promo",
  "t_referral_config",
  "t_blogs",
  "t_sla",
  "t_archetype_rules",
  "t_insight_rules",
];
const EXPORT_CHUNK_SIZE = 250;

function agentAction_(body) {
  switch (body.action) {
    case "approve":
      return { ok: true, approved: approveQuestions(idList_(body.ids)) };
    case "retire":
      return { ok: true, retired: withLock_(() => retireQuestions_(idList_(body.ids))) };
    case "activateExam":
      return { ok: true, activated: withLock_(() => setExamActive_(idList_(body.ids))) };
    case "activateRule":
      return { ok: true, activated: withLock_(() => setRuleActive_(body.sheet, idList_(body.ids))) };
    case "preview": {
      const list = agentTables_(body.tables);
      const d1Cache = {};
      return { ok: true, tables: list.map((t) => previewTable_(t, body.ids, list, d1Cache)) };
    }
    case "export":
      return {
        ok: true,
        tables: withLock_(() => {
          const list = agentTables_(body.tables);
          const d1Cache = {};
          const ordered = orderExportTables_(list, d1Cache);
          if (ordered.indexOf("t_bank_soal") !== -1 && ordered.indexOf("t_blueprint_ujian") !== -1) {
            const pre = ordered.map((t) => previewTable_(t, body.ids, list, d1Cache));
            const blockedPre = pre.find((p) => p.blocked);
            if (blockedPre) {
              return list.map((t) => ({ table: t, sent: 0, error: blockedPre.blocked, blocked: blockedPre.blocked }));
            }
          }
          return ordered.map((t) => exportTable_(t, body.ids, list, d1Cache));
        }),
      };
    // Tick / clear `hapus` (after the user said yes). Checks tryout history per id; the
    // real delete still happens only when a person presses Kirim ke aplikasi.
    case "markDelete": {
      const table = body.sheet === "t_blueprint_ujian" ? "t_blueprint_ujian" : "t_bank_soal";
      return {
        ok: true,
        result: idList_(body.ids).map((id) => {
          try {
            return Object.assign({ ok: true }, withLock_(() => setDeleteFlag_(table, id, body.undo !== true)));
          } catch (e) {
            return { id: id, ok: false, error: e.message };
          }
        }),
      };
    }
    case "deleteOrphans":
      return { ok: true, deleted: idList_(body.ids).map((id) => ({ id: id, sections: deleteOrphanSections(id) })) };
    case "replaceSections":
      return { ok: true, result: withLock_(() => replaceExamSections_(body.id_jenis, body.sections)) };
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
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  assertQuestionStatusChangeSafe_(ss, ids, 0, "Tidak bisa menonaktifkan/mengarsipkan soal");
  return setStatus_("t_bank_soal", "id", ids, 0, note || "retired by AI", true);
}

function setRuleActive_(sheetName, ids) {
  if (sheetName !== "t_archetype_rules" && sheetName !== "t_insight_rules") {
    throw new Error(`Invalid rule sheet "${sheetName}"`);
  }
  return setStatus_(sheetName, "id", ids, 1, "activated by AI", false);
}

function replaceExamSections_(idJenis, sections) {
  const target = String(idJenis || "").trim();
  if (!target) throw new Error("id_jenis is required");
  if (!Array.isArray(sections) || !sections.length) throw new Error("sections must be a non-empty array");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bpRow = readTable_(getTab_(ss, "t_blueprint_ujian")).rows.find((r) => String(r.id_jenis).trim() === target);
  if (bpRow && isTruthyFlag_(bpRow.status_aktif) && !isTruthyFlag_(bpRow.segera_hadir)) {
    const problems = shortSections_(ss, sections, isTruthyFlag_(bpRow.fixed_questions));
    if (problems.length) {
      throw new Error(`Cannot update sections of active exam "${target}". ${problems.join("; ")}.`);
    }
  }
  const sh = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
  const last = lastDataRow_(sh);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const idIdx = headers.indexOf("id_jenis");
  const vals = last >= 2 ? sh.getRange(2, 1, last - 1, headers.length).getValues() : [];
  let deleted = 0;
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][idIdx]).trim() === target) {
      sh.deleteRow(i + 2);
      deleted++;
    }
  }
  const rows = sections.map((s) => headers.map((h) => (h === "id_jenis" ? target : s[h] !== undefined ? s[h] : "")));
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  changeLogSheet_(ss).appendRow([new Date(), "rule_komposisi__t_blueprint_ujian", target, "replaceSections", deleted, rows.length]);
  SpreadsheetApp.flush();
  return { id_jenis: target, deleted: deleted, added: rows.length };
}

function setExamActive_(ids) {
  // Same check as the Atur Paket Tryout form: nothing is switched on if any paket is short.
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const bps = readTable_(getTab_(ss, "t_blueprint_ujian")).rows;
  const rules = readTable_(getTab_(ss, "rule_komposisi__t_blueprint_ujian")).rows;
  const problems = [];
  ids.forEach((id) => {
    const bpRow = bps.find((r) => String(r.id_jenis).trim() === id);
    if (bpRow && isTruthyFlag_(bpRow.segera_hadir)) return;
    const isFixed = Boolean(bpRow && String(bpRow.fixed_questions).trim() === "1");
    const sections = rules.filter((r) => String(r.id_jenis).trim() === id);
    shortSections_(ss, sections, isFixed).forEach((m) => problems.push(`${id}: ${m}`));
  });
  if (problems.length) throw new Error(`Cannot activate. ${problems.join("; ")}. Write and approve the missing questions first.`);
  return setStatus_("t_blueprint_ujian", "id_jenis", ids, 1, "activated by AI", false);
}

function orderExportTables_(list, d1Cache) {
  const soalIdx = list.indexOf("t_bank_soal");
  const bpIdx = list.indexOf("t_blueprint_ujian");
  if (soalIdx === -1 || bpIdx === -1 || bpIdx < soalIdx) return list;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetBp = readTable_(getTab_(ss, "t_blueprint_ujian")).rows;
  const sheetActive = new Set(sheetBp.filter((r) => isActiveReadyBlueprint_(r)).map((r) => str_(r.id_jenis)));
  const d1Bp = readD1TableAll_("t_blueprint_ujian", d1Cache);
  const deactivatedInSheet = d1Bp.some((r) => isActiveReadyBlueprint_(r) && !sheetActive.has(str_(r.id_jenis)));
  if (!deactivatedInSheet) return list;
  const copy = list.slice();
  copy[soalIdx] = "t_blueprint_ujian";
  copy[bpIdx] = "t_bank_soal";
  return copy;
}

function previewTable_(table, ids, batchTables, d1Cache) {
  const data = getSheetDataForExport(table);
  const blocked = exportBlockReason_(table, data, ids, batchTables, d1Cache);
  if (table === "t_bank_soal" && ids && ids.length) {
    const want = ids.map(String);
    const d = data.diff;
    const pending = (d.pending || []).filter((p) => want.indexOf(p.key) !== -1);
    const diff = Object.assign({}, d, { pending: pending, added: pending.filter((p) => p.kind === "baru").length, changed: pending.filter((p) => p.kind === "berubah").length, changes: (d.changes || []).filter((c) => want.indexOf(c.key) !== -1), selected: want.length });
    return { table: table, rows: want.length, hiddenRows: 0, diff: diff, blocked: blocked };
  }
  const warning = table === "t_blueprint_ujian" && !blocked ? stockWarningText_(SpreadsheetApp.getActiveSpreadsheet()) : "";
  return { table: table, rows: data.rows.length, hiddenRows: data.hiddenRows || 0, diff: data.diff, blocked: blocked, warning: warning };
}

// Same guards as the sidebar, but stricter: the AI never deletes rows from D1.
function exportBlockReason_(table, data, ids, batchTables, d1Cache) {
  if (!data.rows.length) return "tab is empty";
  if (table !== "t_bank_soal") {
    if (data.hiddenRows) return `${data.hiddenRows} rows are hidden by a filter and would be deleted from the app. Clear the filter first.`;
    if (data.diff && data.diff.onlyInD1) return `${data.diff.onlyInD1} rows exist only in the app and would be deleted. A human must export this from the sheet.`;
  }
  if (table === "t_bank_soal" || table === "t_blueprint_ujian") {
    const stockBlock = exportBlueprintBlockReason_(table, data, ids, batchTables, d1Cache);
    if (stockBlock) return stockBlock;
  }
  return "";
}

function exportTable_(table, ids, batchTables, d1Cache) {
  let data = getSheetDataForExport(table);
  const blocked = exportBlockReason_(table, data, ids, batchTables, d1Cache);
  if (blocked) return { table: table, sent: 0, error: blocked, blocked: blocked };
  const picked = table === "t_bank_soal" && ids && ids.length;
  if (picked) data = onlyRows_(data, ids);
  sendTable_(table, data, picked ? `oleh AI (${data.rows.length} soal dipilih)` : "oleh AI", batchTables, d1Cache);
  if (d1Cache) delete d1Cache[table];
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
  out.openPopup = triggers.indexOf("onOpenInstalled") !== -1;
  return out;
}
