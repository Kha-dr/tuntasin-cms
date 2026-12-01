/**
 * Aturan Profil & Insight: one dialog for t_archetype_rules and t_insight_rules.
 * Mirrors salesDialog/sales.js: rows are sorted by urutan, shown with plain-language
 * summaries, and edited in a checked form. Writes go to the sheet only (Kirim ke aplikasi
 * sends them) and are logged in Log Perubahan.
 */

const RULES_KINDS = {
  archetype: { table: "t_archetype_rules", key: "id" },
  insight: { table: "t_insight_rules", key: "id" },
};

function showRulesDialog() {
  showRulesDialog_(null, null);
}

/** kind: archetype | insight; focus: the row's id value, or null. */
function showRulesDialog_(kind, focus) {
  const t = HtmlService.createTemplateFromFile("rulesDialog");
  t.opts = jsonForHtml_({ kind: kind || "archetype", focus: focus === undefined ? null : focus });
  SpreadsheetApp.getUi().showModalDialog(t.evaluate().setWidth(920).setHeight(660), "Aturan Profil & Insight");
}

/** From the panel: open on the selected row of a rules tab. */
function showRulesDialogAtRow(sheetKey, row) {
  const kind = Object.keys(RULES_KINDS).find((k) => RULES_KINDS[k].table === sheetKey) || "archetype";
  const sh = getTab_(SpreadsheetApp.getActiveSpreadsheet(), RULES_KINDS[kind].table);
  const headers = sh ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
  const keyIdx = headers.indexOf(RULES_KINDS[kind].key);
  const focus = sh && keyIdx !== -1 && row >= 2 ? String(sh.getRange(row, keyIdx + 1).getValue()).trim() : null;
  showRulesDialog_(kind, focus || null);
}

function getRulesData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const out = {};
  Object.keys(RULES_KINDS).forEach((kind) => {
    const k = RULES_KINDS[kind];
    const sh = getTab_(ss, k.table);
    if (!sh) { out[kind] = []; return; }
    const last = lastDataRow_(sh);
    const values = last > 0 ? sh.getRange(1, 1, last, sh.getLastColumn()).getValues() : [[]];
    const headers = values[0].map(String);
    const rows = values.slice(1).map((r, i) => {
      const o = { _row: i + 2 };
      headers.forEach((h, c) => {
        const v = r[c];
        o[h] = v === null || v === undefined ? "" : String(v);
      });
      o._desc = describeRow_(k.table, (h) => (o[h] === undefined ? "" : o[h]), ss);
      return o;
    });
    rows.sort((a, b) => (Number(a.urutan) || 100) - (Number(b.urutan) || 100));
    out[kind] = rows;
  });
  out.help = {
    archetype: COLUMN_HELP.t_archetype_rules || {},
    insight: COLUMN_HELP.t_insight_rules || {},
  };
  return out;
}

function saveRuleRow(kind, rowNum, obj) {
  const k = RULES_KINDS[kind];
  if (!k) throw new Error(`Unknown kind: ${kind}`);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getTab_(ss, k.table);
  if (!sh) throw new Error(`Tab ${k.table} belum ada. Jalankan Setup dulu.`);
  const id = String(obj.id || "").trim();
  if (!id) throw new Error("Kode unik (id) wajib diisi.");
  const urutan = Number(obj.urutan);
  if (!Number.isInteger(urutan)) throw new Error("Urutan harus berupa angka bulat.");

  const last = lastDataRow_(sh);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const values = last >= 2 ? sh.getRange(2, 1, last - 1, headers.length).getValues() : [];
  const idIdx = headers.indexOf("id");
  values.forEach((r, i) => {
    const existingRow = i + 2;
    if (existingRow !== rowNum && String(r[idIdx]).trim() === id) {
      throw new Error(`Kode "${id}" sudah dipakai di baris ${existingRow}.`);
    }
  });

  try {
    const parsed = JSON.parse(obj.variants_json || "[]");
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("empty");
  } catch (e) {
    throw new Error("Variasi tidak boleh kosong dan harus valid.");
  }

  const rowValues = headers.map((h) => (obj[h] === undefined || obj[h] === null ? "" : obj[h]));
  const log = changeLogSheet_(ss);
  const now = new Date();
  if (rowNum && rowNum >= 2) {
    const before = sh.getRange(rowNum, 1, 1, headers.length).getValues()[0];
    sh.getRange(rowNum, 1, 1, headers.length).setValues([rowValues]);
    headers.forEach((h, c) => {
      if (String(before[c]) !== String(rowValues[c])) {
        log.appendRow([now, k.table, id, h, String(before[c]), String(rowValues[c])]);
      }
    });
  } else {
    sh.getRange(sh.getLastRow() + 1, 1, 1, headers.length).setValues([rowValues]);
    log.appendRow([now, k.table, id, "tambah", "", id]);
  }
  SpreadsheetApp.flush();
  return getRulesData();
}

function deleteRuleRow(kind, rowNum) {
  const k = RULES_KINDS[kind];
  if (!k || !rowNum || rowNum < 2) throw new Error("Baris tidak valid.");
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = getTab_(ss, k.table);
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const id = String(sh.getRange(rowNum, headers.indexOf("id") + 1).getValue()).trim();
  sh.deleteRow(rowNum);
  changeLogSheet_(ss).appendRow([new Date(), k.table, id, "hapus", id, ""]);
  SpreadsheetApp.flush();
  return getRulesData();
}
