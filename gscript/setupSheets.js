/**
 * One-click formatter (menu: TuntasIn -> Pengaturan -> Setup / format sheet) and the
 * onEdit guard that keeps formula columns intact. Safe to re-run.
 */

// Apps Script setFormula() takes English syntax with commas, whatever the sheet locale.
// Built at call time so they reference the rules tab by its current title.
function guardedFormulas_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const r = `'${getTab_(ss, "rule_komposisi__t_blueprint_ujian").getName()}'`;
  return {
    t_blueprint_ujian: {
      D2: '=BYROW(A2:A, LAMBDA(kode, IF(kode="", "", "[" & TEXTJOIN(",", TRUE, IFERROR(FILTER(json_builder!B2:B, json_builder!A2:A=kode), "")) & "]")))',
    },
    json_builder: {
      A1: `=UNIQUE(${r}!A1)`,
      A2: `=ARRAYFORMULA(${r}!A2:A)`,
      B2: `=ARRAYFORMULA(IF(${r}!B2:B="", "", "{""kategori"":""" & ${r}!B2:B & """,""jumlah"":" & ${r}!C2:C & ",""kesulitan"":""" & ${r}!D2:D & """,""budget_detik"":" & ${r}!E2:E & ",""skoring"":""" & ${r}!F2:F & """}"))`,
    },
  };
}

/**
 * Simple trigger. Undoes edits to formula areas: t_blueprint_ujian column D
 * (row 2 and below) and every cell of json_builder. Runs for the owner too,
 * which the sheet protection cannot block.
 */
function onEdit(e) {
  if (!e || !e.range) return;
  const sheet = e.range.getSheet();
  const name = tabKey_(sheet.getName());
  const r = e.range;

  if (name === "t_blueprint_ujian") {
    const col = 4;
    if (r.getColumn() <= col && r.getLastColumn() >= col && r.getLastRow() >= 2) {
      // Only column D below row 2 is cleared; the rest of a dragged or pasted row is kept.
      const top = Math.max(r.getRow(), 3);
      if (r.getLastRow() >= top) sheet.getRange(top, col, r.getLastRow() - top + 1, 1).clearContent();
      if (r.getRow() === 1) sheet.getRange("D1").setValue("rule_komposisi");
      if (r.getNumColumns() === 1) {
        e.source.toast("Kolom rule_komposisi terisi otomatis dari Bagian Soal Paket.", "Dikembalikan", 5);
      }
    }
    // Any edit on this tab puts D2 back when it no longer holds the json_builder formula:
    // cleared, overwritten, or gone with a deleted row 2 (a working one is left alone).
    const d2 = sheet.getRange("D2");
    if (!/json_builder/i.test(d2.getFormula())) d2.setFormula(guardedFormulas_().t_blueprint_ujian.D2);
    if (r.getLastRow() >= 2) {
      fillDefaults_(sheet, Math.max(r.getRow(), 2), r.getLastRow(), BLUEPRINT_LOCKED_, true);
      guardManualStockEdit_(e, sheet, name, ["status_aktif", "segera_hadir", "fixed_questions"]);
    }
    return;
  }

  if (name === "t_bank_soal" && r.getLastRow() >= 2) {
    defaultStatusZero_(sheet, Math.max(r.getRow(), 2), r.getLastRow());
    guardManualStockEdit_(e, sheet, name, ["status_aktif", "kategori", "kesulitan"]);
    return;
  }

  if (name === "rule_komposisi__t_blueprint_ujian" && r.getLastRow() >= 2) {
    guardManualStockEdit_(e, sheet, name, ["id_jenis", "kategori", "jumlah", "kesulitan"]);
    return;
  }

  if (name === "json_builder") {
    r.clearContent();
    Object.entries(guardedFormulas_().json_builder).forEach(([a1, f]) =>
      sheet.getRange(a1).setFormula(f),
    );
    sheet.getRange("B1").setValue("json_object");
    e.source.toast(
      "json_builder hanya berisi rumus. Edit rule_komposisi__t_blueprint_ujian.",
      "Dibatalkan",
      5,
    );
  }
}

// t_bank_soal rule: a question is inactive (0) until someone approves it.
// Fills 0 into an empty status_aktif on rows that have any content.
// Paket Tryout columns with one fixed value: every paket is a fixed question set and open
// to everyone. Forced on hand edits, AI pushes, the paket form and export.
const BLUEPRINT_LOCKED_ = { fixed_questions: 1, subscriber_only: 0 };

function defaultStatusZero_(sheet, top, bottom) {
  fillDefaults_(sheet, top, bottom, { status_aktif: 0 });
}

// Fills empty default columns of edited rows that have other data (typed, dragged or pasted).
// force: also overwrite a different value.
function fillDefaults_(sheet, top, bottom, defaults, force) {
  bottom = Math.min(bottom, top + 500);
  const width = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
  const cols = Object.keys(defaults).map((h) => [headers.indexOf(h), defaults[h]]).filter(([c]) => c !== -1);
  if (!cols.length) return;
  const values = sheet.getRange(top, 1, bottom - top + 1, width).getValues();
  values.forEach((row, i) => {
    if (!row.some((v, c) => !cols.some(([d]) => d === c) && String(v).trim() !== "")) return;
    cols.forEach(([c, v]) => {
      const empty = row[c] === "" || row[c] === null;
      if (empty || (force && String(row[c]).trim() !== String(v))) sheet.getRange(top + i, c + 1).setValue(v);
    });
  });
}

// Deleting row 2 of Paket Tryout by hand removes the D2 formula that fills
// rule_komposisi for every paket. Put it (and json_builder's) back if missing.
function restoreFormulas_(ss) {
  const f = guardedFormulas_();
  const fixed = [];
  const bp = getTab_(ss, "t_blueprint_ujian").getRange("D2");
  if (!/json_builder/i.test(bp.getFormula())) { bp.setFormula(f.t_blueprint_ujian.D2); fixed.push("Paket Tryout D2"); }
  const jb = getTab_(ss, "json_builder");
  Object.entries(f.json_builder).forEach(([a1, formula]) => {
    if (!jb.getRange(a1).getFormula()) { jb.getRange(a1).setFormula(formula); fixed.push(`json_builder ${a1}`); }
  });
  return fixed.length ? `restored ${fixed.join(", ")}` : "all present";
}

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const log = [];
  const step = (label, fn) => {
    try {
      const note = fn();
      log.push(`OK   ${label}${note ? ` (${note})` : ""}`);
    } catch (err) {
      log.push(`FAIL ${label}: ${err.message}`);
    }
  };

  step("Fill missing or empty tabs from the app", () => restoreEmptyTabs_(ss));
  step("Rename tabs", () => renameTabs_(ss));
  step("Ensure columns", () => ensureColumns_(ss));
  step("Remove old Panduan tab", () => removePanduan_(ss));
  step("Formulas in place", () => restoreFormulas_(ss));
  step("Protect formula areas", () => protectFormulaAreas_(ss));
  // json_builder is formulas only: hidden. Bagian Soal Paket stays visible so the team can
  // read the sections (the Atur Paket Tryout form is still the way to change them).
  step("Hide json_builder, show Bagian Soal Paket", () => {
    getTab_(ss, "json_builder").hideSheet();
    const rules = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
    rules.showSheet();
    // Soal tetap and Latihan singkat are no longer set by the team: hide their columns
    // (values stay and are still sent to the app).
    const bp = getTab_(ss, "t_blueprint_ujian");
    const bpHeaders = bp.getRange(1, 1, 1, bp.getLastColumn()).getValues()[0];
    ["fixed_questions", "subscriber_only"].forEach((h) => {
      const i = bpHeaders.indexOf(h);
      if (i !== -1) bp.hideColumns(i + 1);
    });
    // Every column of Bagian Soal Paket is shown, budget_detik included.
    rules.showColumns(1, rules.getMaxColumns());
  });
  step("Freeze headers + tab colors", () => styleTabs_(ss));
  step("Number/text formats", () => setFormats_(ss));
  step("Data validation", () => setValidation_(ss));
  step("Conditional formatting", () => setConditionalFormats_(ss));
  step("Header notes", () => setHeaderNotes_(ss));
  step("Filter views", () => addFilterViews_(ss));
  step("Open pop-up + panel", () => installOpenTrigger_(ss));
  step("Tab order", () => orderTabs_(ss));

  SpreadsheetApp.getUi().alert("Setup / format sheet\n\n" + log.join("\n"));
}

/**
 * Tabs the app owns that are missing, empty or lost their header row (a new tab, or a
 * tab that was cleared by mistake) are filled from the app. Tabs that have data rows
 * are never touched: the sheet is the source and may hold edits not sent yet.
 * Paket Tryout is not here: importing it would delete the rule_komposisi formula.
 * When the app has nothing (or cannot be reached), the tab gets its header row only;
 * an empty tab is never sent, so the app keeps its rows.
 */
const RESTORE_TABLES = [
  "t_bank_soal", "t_paket_ujian", "t_promo", "t_referral_config", "t_blogs", "t_sla",
  "t_archetype_rules", "t_insight_rules", "t_feedback_soal", "t_log_transaksi", "rekap_akun",
];

function restoreEmptyTabs_(ss) {
  const done = [];
  RESTORE_TABLES.forEach((table) => {
    const sheetKey = TABLE_TO_SHEET_MAP[table];
    const sh = getTab_(ss, sheetKey);
    const hasHeader = sh && sh.getLastColumn() > 0 && String(sh.getRange(1, 1).getValue()).trim() !== "";
    if (sh && hasHeader && lastDataRow_(sh) >= 2) return;
    try {
      let offset = 0;
      for (let first = true; ; first = false) {
        const res = readChunkFromD1ToSheet(table, offset, 500, first);
        offset += res.count || 0;
        if (!res.count || offset >= (res.total || 0)) break;
      }
      if (offset) { done.push(`${tabTitle_(sheetKey)} (${offset} baris dari aplikasi)`); return; }
    } catch (e) {
      // App unreachable or table not there yet: fall through to a header-only tab.
    }
    const tab = getTab_(ss, sheetKey) || ss.insertSheet(tabTitle_(sheetKey));
    const headers = Object.keys(COLUMN_HELP[sheetKey] || {});
    if (headers.length && String(tab.getRange(1, 1).getValue()).trim() === "") {
      tab.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
    }
    done.push(`${tabTitle_(sheetKey)} (kosong)`);
  });
  return done.join(", ");
}

function ensureColumns_(ss) {
  const schema = {
    t_blueprint_ujian: [
      "id_jenis",
      "nama_ujian",
      "durasi_detik",
      "rule_komposisi",
      "deskripsi",
      "featured",
      "subscriber_only",
      "free_trial",
      "new",
      "fixed_questions",
      "segera_hadir",
      "status_aktif",
      "hapus",
    ],
    // Only the delete flag is ensured here; the other Bank Soal columns come from the app.
    t_bank_soal: ["hapus"],
    t_paket_ujian: [
      "id_paket",
      "nama_paket",
      "harga",
      "kuota",
      "jangka_waktu_hari",
      "jangka_waktu_jam",
      "deskripsi",
      "featured",
      "status_aktif",
    ],
  };

  const added = [];

  Object.entries(schema).forEach(([sheetName, expectedCols]) => {
    const sh = getTab_(ss, sheetName);
    if (!sh) return;
    const lastCol = sh.getLastColumn();
    const existing =
      lastCol > 0
        ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map((v) => String(v).trim())
        : [];

    let currentLastCol = lastCol;
    expectedCols.forEach((col) => {
      if (!existing.includes(col)) {
        currentLastCol++;
        if (currentLastCol > sh.getMaxColumns()) {
          sh.insertColumnAfter(sh.getMaxColumns());
        }
        sh.getRange(1, currentLastCol).setValue(col);
        existing.push(col);
        added.push(`${sheetName}.${col}`);
      }
    });
  });

  return added.length ? `added columns: ${added.join(", ")}` : "";
}

// The person running setup (the owner) stays an editor automatically and cannot
// be removed, so stripping every listed editor leaves only them. No email lookup
// needed, which avoids the extra userinfo.email permission.
function protectFormulaAreas_(ss) {
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE)
    .filter((p) => p.getDescription().startsWith("CMS:"))
    .forEach((p) => p.remove());
  ss.getProtections(SpreadsheetApp.ProtectionType.SHEET)
    .filter((p) => p.getDescription().startsWith("CMS:"))
    .forEach((p) => p.remove());

  const sheetProt = getTab_(ss, "json_builder")
    .protect()
    .setDescription("CMS: json_builder formulas");
  sheetProt.removeEditors(sheetProt.getEditors());
  if (sheetProt.canDomainEdit()) sheetProt.setDomainEdit(false);
  // Paket tabs stay freely editable (typing, fill-down, paste): onEdit restores the
  // rule_komposisi formula and checks stock, so no protection prompt is needed.
  // The change log is written by the tools as whoever runs them, so a hard lock
  // would break their actions. Warning-only keeps hand edits deliberate.
  const log = changeLogSheet_(ss);
  log.protect().setWarningOnly(true).setDescription("CMS: catatan otomatis, jangan diubah");
}

// Tab colors by group: guide (blue), questions and exams (green), sales
// (orange), website (teal), log (grey), team notes (light grey).
const TAB_GROUPS = [
  { color: "#6aa84f", tabs: ["t_bank_soal", "t_blueprint_ujian", "rule_komposisi__t_blueprint_ujian", "t_feedback_soal"] },
  { color: "#e69138", tabs: ["t_paket_ujian", "t_promo", "t_referral_config", "rekap_pembayaran", "akun_mencurigakan"] },
  { color: "#45818e", tabs: ["t_blogs", "t_sla", "t_archetype_rules", "t_insight_rules"] },
  { color: "#999999", tabs: ["log_perubahan"] },
];
// Tabs the app never reads. Kept, labelled, and moved to the end.
const NOTE_TABS = ["Master Soal", "Timeline", "Website", "Marketing"];

function styleTabs_(ss) {
  TAB_GROUPS.forEach((g) => g.tabs.forEach((name) => {
    const sh = getTab_(ss, name);
    if (!sh) return;
    sh.setTabColor(g.color);
    sh.setFrozenRows(1);
  }));
  const jb = getTab_(ss, "json_builder");
  if (jb) jb.setTabColor("#8e7cc3");
  NOTE_TABS.forEach((name) => {
    const sh = getTab_(ss, name);
    if (!sh) return;
    sh.setTabColor("#d9d9d9");
    sh.getRange("A1").setNote("Catatan tim. Tab ini tidak dikirim ke aplikasi.");
  });
}

// Groups in order, team notes last.
function orderTabs_(ss) {
  const order = [].concat(...TAB_GROUPS.map((g) => g.tabs), NOTE_TABS).filter((n) => getTab_(ss, n));
  const active = ss.getActiveSheet();
  order.forEach((name, i) => {
    ss.setActiveSheet(getTab_(ss, name));
    ss.moveActiveSheet(i + 1);
  });
  ss.setActiveSheet(active);
  return `${order.length} tabs`;
}

function colRange_(sheet, header) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const idx = headers.indexOf(header);
  if (idx === -1)
    throw new Error(`${sheet.getName()}: column "${header}" not found`);
  return sheet.getRange(2, idx + 1, sheet.getMaxRows() - 1, 1);
}

// Columns with a Table column type already control their own format and reject
// setNumberFormat, so those are skipped and listed.
function setFormats_(ss) {
  const soal = getTab_(ss, "t_bank_soal");
  const rule = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
  const bp = getTab_(ss, "t_blueprint_ujian");
  const paket = getTab_(ss, "t_paket_ujian");
  const skipped = [];
  [
    [soal, "kesulitan", "0"],
    [soal, "kunci_jawaban", "@"],
    [bp, "durasi_detik", "0"],
    [rule, "jumlah", "0"],
    [rule, "budget_detik", "0"],
    [rule, "kesulitan", "@"],
    [rule, "skoring", "@"],
    ...(paket
      ? [
          [paket, "jangka_waktu_hari", "0"],
          [paket, "jangka_waktu_jam", "0"],
        ]
      : []),
  ].forEach(([sh, h, fmt]) => {
    try {
      colRange_(sh, h).setNumberFormat(fmt);
    } catch (err) {
      skipped.push(`${sh.getName()}.${h}`);
    }
  });
  return skipped.length
    ? `skipped typed Table columns: ${skipped.join(", ")}`
    : "";
}

// Columns that really are 0/1. Any other column carrying the 0/1 dropdown is a stray.
const BOOL_COLUMNS = {
  t_bank_soal: ["status_aktif"],
  t_blueprint_ujian: ["status_aktif", "segera_hadir", "featured", "subscriber_only", "free_trial", "new", "fixed_questions"],
  t_paket_ujian: ["featured", "status_aktif"],
  t_promo: ["status_aktif"],
  t_referral_config: ["status_aktif"],
  t_sla: ["status_aktif"],
  t_archetype_rules: ["status_aktif"],
  t_insight_rules: ["status_aktif", "is_correct", "is_flagged", "requires_timer"],
};

function clearStray01_(sh, boolCols) {
  if (!sh || sh.getLastColumn() < 1) return [];
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const cleared = [];
  headers.forEach((h, c) => {
    if (boolCols.indexOf(h) !== -1) return;
    const dv = sh.getRange(2, c + 1).getDataValidation();
    if (!dv || dv.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return;
    const list = (dv.getCriteriaValues()[0] || []).map(String);
    if (list.length === 2 && list.indexOf("0") !== -1 && list.indexOf("1") !== -1) {
      sh.getRange(2, c + 1, sh.getMaxRows() - 1, 1).clearDataValidations();
      cleared.push(h);
    }
  });
  return cleared;
}

function setValidation_(ss) {
  const soal = getTab_(ss, "t_bank_soal");
  const rule = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
  const bp = getTab_(ss, "t_blueprint_ujian");
  const paket = getTab_(ss, "t_paket_ujian");
  const DV = SpreadsheetApp.newDataValidation;

  // A column insert once left 0/1 dropdowns on the wrong columns (deskripsi).
  // Remove only those strays; hand-made rules (kunci_jawaban regex, rule
  // formulas, unique id_paket) stay.
  Object.keys(BOOL_COLUMNS).forEach((key) => clearStray01_(getTab_(ss, key), BOOL_COLUMNS[key]));

  colRange_(soal, "kesulitan").setDataValidation(
    DV()
      .requireNumberBetween(1, 10)
      .setAllowInvalid(false)
      .setHelpText("Bilangan bulat 1-10")
      .build(),
  );
  colRange_(rule, "id_jenis").setDataValidation(
    DV()
      .requireValueInRange(bp.getRange("A2:A"), true)
      .setAllowInvalid(false)
      .setHelpText("Harus ada di t_blueprint_ujian.id_jenis")
      .build(),
  );
  const bool01 = DV()
    .requireValueInList(["0", "1"], true)
    .setAllowInvalid(false)
    .setHelpText("0 = nonaktif, 1 = aktif")
    .build();

  if (soal) {
    try {
      colRange_(soal, "status_aktif").setDataValidation(bool01);
    } catch (err) {
      // safe fallback
    }
  }

  // `hapus`: a real checkbox (ticked = delete on the next Kirim ke aplikasi).
  [soal, bp].forEach((sh) => {
    if (!sh) return;
    try {
      colRange_(sh, "hapus").setDataValidation(DV().requireCheckbox().setAllowInvalid(true).build());
    } catch (err) {}
  });

  if (bp) {
    ["featured", "subscriber_only", "free_trial", "new", "fixed_questions", "segera_hadir", "status_aktif"].forEach((h) => {
      try {
        colRange_(bp, h).setDataValidation(bool01);
      } catch (err) {
        // safe fallback for missing or typed Table columns
      }
    });
  }

  const numberRule = (min, max, help) => {
    const b = DV();
    (max === undefined ? b.requireNumberGreaterThanOrEqualTo(min) : b.requireNumberBetween(min, max));
    return b.setAllowInvalid(false).setHelpText(help).build();
  };
  const ref = getTab_(ss, "t_referral_config");
  if (ref) {
    [["persen_diskon", numberRule(0, 100, "Persen 0-100, atau kosong")], ["nominal_diskon", numberRule(0, undefined, "Rupiah tanpa titik, atau kosong")],
      ["min_penggunaan", numberRule(1, undefined, "Minimal 1")], ["bonus_kuota", numberRule(0, undefined, "Angka 0 atau lebih")],
      ["bonus_hari", numberRule(0, undefined, "Angka 0 atau lebih")], ["status_aktif", bool01]].forEach(([h, r]) => {
      try { colRange_(ref, h).setDataValidation(r); } catch (err) {}
    });
  }
  const sla = getTab_(ss, "t_sla");
  if (sla) {
    [["urutan", numberRule(0, undefined, "Urutan tampil, 1 paling atas")], ["status_aktif", bool01]].forEach(([h, r]) => {
      try { colRange_(sla, h).setDataValidation(r); } catch (err) {}
    });
  }

  // Kode Promo: every column checked by its header name, so an inserted column
  // can never shift a rule onto the wrong column again.
  const promo = getTab_(ss, "t_promo");
  if (promo && paket) {
    promo.getRange(2, 1, promo.getMaxRows() - 1, promo.getLastColumn()).clearDataValidations();
    colRange_(promo, "id_paket").setDataValidation(
      DV().requireValueInRange(colRange_(paket, "id_paket"), true).setAllowInvalid(true)
        .setHelpText("Kode paket dari Harga Paket, atau * untuk semua paket").build(),
    );
    colRange_(promo, "persen_diskon").setDataValidation(
      DV().requireNumberBetween(0, 100).setAllowInvalid(false).setHelpText("Persen potongan 0-100, atau kosong").build(),
    );
    colRange_(promo, "nominal_diskon").setDataValidation(
      DV().requireNumberGreaterThanOrEqualTo(0).setAllowInvalid(false).setHelpText("Potongan Rupiah tanpa titik, atau kosong").build(),
    );
    colRange_(promo, "batas_waktu").setDataValidation(
      DV().requireDate().setAllowInvalid(false).setHelpText("Tanggal dan jam, mis. 2026-12-31 23:59:59").build(),
    );
    colRange_(promo, "status_aktif").setDataValidation(bool01);
  }

  if (paket) {
    ["featured", "status_aktif"].forEach((h) => {
      try {
        colRange_(paket, h).setDataValidation(bool01);
      } catch (err) {
        // safe fallback for missing or typed Table columns
      }
    });

    const nonNegative = DV()
      .requireNumberGreaterThanOrEqualTo(0)
      .setAllowInvalid(false)
      .setHelpText("Bilangan bulat >= 0 atau kosong")
      .build();
    ["jangka_waktu_hari", "jangka_waktu_jam"].forEach((h) => {
      try {
        colRange_(paket, h).setDataValidation(nonNegative);
      } catch (err) {
        // column may not exist yet
      }
    });

    try {
      colRange_(paket, "kuota").setDataValidation(
        numberRule(1, undefined, "Minimal 1 kuota (paket langganan juga wajib memiliki kuota tryout baru)"),
      );
    } catch (err) {
      // column may not exist yet
    }
  }
}

// Hover notes on header cells: what goes in the column, with a real example.
// Column notes live in columns.js (COLUMN_HELP), shared with the panel.

// Saved filter views (Data -> Filter views). Unlike a normal filter they only
// change your own view, so they never hide rows from Export to D1.
const FILTER_VIEWS = [
  { sheet: "t_bank_soal", title: "Menunggu review (status_aktif = 0)", col: "status_aktif", value: "0" },
  { sheet: "t_bank_soal", title: "Aktif (status_aktif = 1)", col: "status_aktif", value: "1" },
  { sheet: "t_blueprint_ujian", title: "Menunggu review (status_aktif = 0)", col: "status_aktif", value: "0" },
];

function addFilterViews_(ss) {
  const id = ss.getId();
  const meta = Sheets.Spreadsheets.get(id, { fields: "sheets(properties(sheetId,title),filterViews(title))" });
  const requests = [];
  FILTER_VIEWS.forEach((v) => {
    const tab = getTab_(ss, v.sheet);
    const s = tab && meta.sheets.find((x) => x.properties.title === tab.getName());
    if (!s || (s.filterViews || []).some((f) => f.title === v.title)) return; // already there
    const sh = getTab_(ss, v.sheet);
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    requests.push({
      addFilterView: {
        filter: {
          title: v.title,
          range: { sheetId: s.properties.sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: headers.length },
          filterSpecs: [{
            columnIndex: headers.indexOf(v.col),
            filterCriteria: { condition: { type: "NUMBER_EQ", values: [{ userEnteredValue: v.value }] } },
          }],
        },
      },
    });
  });
  if (requests.length) Sheets.Spreadsheets.batchUpdate({ requests }, id);
  return requests.length ? `added ${requests.length}` : "already there";
}

function setHeaderNotes_(ss) {
  Object.entries(COLUMN_HELP).forEach(([name, notes]) => {
    const sh = getTab_(ss, name);
    if (!sh) return;
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    Object.entries(notes).forEach(([col, [apa, akibat]]) => {
      const idx = headers.indexOf(col);
      if (idx !== -1) sh.getRange(1, idx + 1).setNote(`${apa}

Akibat: ${akibat}`);
    });
  });
}

function setConditionalFormats_(ss) {
  const AMBER = "#fff2cc";
  const RED = "#f4cccc";
  // Formulas from older per-column versions of this setup, removed on re-run.
  const legacy = "EFGHIJKLMNOPQ".split("").map((c) => `=LEN($C2)*(LEN(${c}2)=0)`);

  // One rule per area. A relative reference (E2) shifts per column inside the
  // range, so a single rule covers E:Q. Red goes first so it wins over amber.
  const apply = (sheet, specs) => {
    // Rows ticked `hapus`: light red and struck through, before the other rules.
    const hc = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String).indexOf("hapus");
    if (hc !== -1) {
      const letter = sheet.getRange(1, hc + 1).getA1Notation().replace(/\d+/g, "");
      specs = [{ a1: `A2:${letter}`, formula: `=$${letter}2=TRUE`, color: "#fde2e2", strike: true }].concat(specs);
    }
    const ours = new Set(specs.map((s) => s.formula).concat(legacy));
    const kept = sheet.getConditionalFormatRules().filter((r) => {
      const c = r.getBooleanCondition();
      const vals = c ? c.getCriteriaValues() : [];
      return !(vals.length && ours.has(String(vals[0])));
    });
    const added = specs.map((s) => {
      const b = SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(s.formula).setBackground(s.color).setRanges([sheet.getRange(s.a1)]);
      if (s.strike) b.setStrikethrough(true);
      return b.build();
    });
    sheet.setConditionalFormatRules(added.concat(kept));
  };

  // t_bank_soal: B=status_aktif C=kategori E..Q=required text columns
  apply(getTab_(ss, "t_bank_soal"), [
    { a1: "E2:Q", formula: "=LEN($C2)*(LEN(E2)=0)", color: RED },
    { a1: "A2:Q", formula: "=LEN($C2)*($B2=0)", color: AMBER },
  ]);
  // t_blueprint_ujian: D=rule_komposisi E=status_aktif
  apply(getTab_(ss, "t_blueprint_ujian"), [
    { a1: "D2:D", formula: '=$D2="[]"', color: RED },
    { a1: "A2:E", formula: "=LEN($A2)*($E2=0)", color: AMBER },
  ]);
}

// Ready-to-paste AI agent prompt with the live link and access code. Showing the
// code is only safe while the sheet is shared with named editors, who can read
// Script Properties anyway.
// Clones only the `agent` branch (CLI + instructions, built by .github/workflows/agent-branch.yml).
const AGENT_PROMPT_PREFIX = "Jalankan: git clone --depth 1 --branch agent https://github.com/Kha-dr/tuntasin-cms tuntasin-cms && cd tuntasin-cms";

/** The message people paste into an AI agent (welcome pop-up and panel copy it). */
function agentPrompt_() {
  const token =
    PropertiesService.getScriptProperties().getProperty("SHEET_WEBHOOK_TOKEN") ||
    "<SHEET_WEBHOOK_TOKEN belum diisi>";
  const sheetUrl = SpreadsheetApp.getActiveSpreadsheet().getUrl();
  return `${AGENT_PROMPT_PREFIX}, lalu jalankan: npm run sheet:init -- --url=${WEBHOOK_URL} --token=${token}\nSheet: ${sheetUrl}\nSetelah itu ikuti AGENTS.md: jalankan npm run sheet:status, jelaskan kondisi sheet, apa yang belum selesai, dan apa saja yang bisa kamu bantu.`;
}

/** Menu: TuntasIn -> Pengaturan -> Ganti kode akses AI. Replaces SHEET_WEBHOOK_TOKEN. */
function rotateAccessCode() {
  const ui = SpreadsheetApp.getUi();
  const answer = ui.alert(
    "Ganti kode akses?",
    "Kode lama langsung tidak berlaku. Semua yang memakai AI agent harus menempel pesan AI yang baru.",
    ui.ButtonSet.YES_NO,
  );
  if (answer !== ui.Button.YES) return;
  // Two random UUIDs without dashes: 64 hex characters.
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
  PropertiesService.getScriptProperties().setProperty("SHEET_WEBHOOK_TOKEN", token);
  ui.alert("Kode akses baru sudah aktif. Salin pesan baru lewat TuntasIn → Minta bantuan AI.");
}

// The guide moved into the panel; the generated Panduan tab is no longer used.
function removePanduan_(ss) {
  const sh = getTab_(ss, "Panduan");
  if (!sh) return "not there";
  ss.deleteSheet(sh);
  PropertiesService.getScriptProperties().deleteProperty("PANDUAN_VERSION");
  return "removed";
}
