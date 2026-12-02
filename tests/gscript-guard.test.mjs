import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GS_DIR = resolve(ROOT, "gscript");

const GS_FILES = [
  "tabs.js",
  "stockGuard.js",
  "examBuilder.js",
  "healthCheck.js",
  "agentActions.js",
  "review.js",
  "publish.js",
  "sheets.js",
  "webhook.js",
  "setupSheets.js",
  "deleteFlags.js",
];

function createSheetEnv(initialTabs, initialD1 = {}) {
  const tabs = {};
  for (const [name, data] of Object.entries(initialTabs)) {
    tabs[name] = {
      name,
      rows: [data.headers.slice(), ...data.rows.map((r) => r.slice())],
      hiddenRows: new Set(data.hiddenRows || []),
      formulas: data.formulas ? { ...data.formulas } : { D2: '=BYROW(...)' },
    };
  }
  const d1 = {};
  for (const [t, rows] of Object.entries(initialD1)) {
    d1[t] = rows.map((r) => ({ ...r }));
  }
  const toasts = [];
  const exportedBatches = [];

  const makeRange = (tab, row, col, numRows = 1, numCols = 1) => ({
    getRow: () => row,
    getColumn: () => col,
    getLastRow: () => row + numRows - 1,
    getLastColumn: () => col + numCols - 1,
    getNumRows: () => numRows,
    getNumColumns: () => numCols,
    getSheet: () => makeSheet(tab),
    getFormula: () => {
      if (numRows === 1 && numCols === 1) {
        const a1 = `${String.fromCharCode(64 + col)}${row}`;
        return tab.formulas[a1] || "";
      }
      return "";
    },
    setFormula: (f) => {
      const a1 = `${String.fromCharCode(64 + col)}${row}`;
      tab.formulas[a1] = f;
    },
    getValues: () => {
      const out = [];
      for (let r = row - 1; r < row - 1 + numRows; r++) {
        const line = [];
        for (let c = col - 1; c < col - 1 + numCols; c++) {
          line.push(tab.rows[r]?.[c] ?? "");
        }
        out.push(line);
      }
      return out;
    },
    getDisplayValues: () => {
      return makeRange(tab, row, col, numRows, numCols)
        .getValues()
        .map((line) => line.map((v) => (v === null || v === undefined ? "" : String(v))));
    },
    getValue: () => tab.rows[row - 1]?.[col - 1] ?? "",
    setValue: (v) => {
      while (tab.rows.length < row) tab.rows.push([]);
      tab.rows[row - 1][col - 1] = v;
    },
    setValues: (vals) => {
      vals.forEach((line, dr) => {
        while (tab.rows.length < row + dr) tab.rows.push([]);
        line.forEach((v, dc) => {
          tab.rows[row - 1 + dr][col - 1 + dc] = v;
        });
      });
    },
    clearContent: () => {
      for (let r = row - 1; r < row - 1 + numRows; r++) {
        if (!tab.rows[r]) continue;
        for (let c = col - 1; c < col - 1 + numCols; c++) {
          tab.rows[r][c] = "";
        }
      }
    },
    setFontWeight: () => makeRange(tab, row, col, numRows, numCols),
    getDataValidation: () => null,
    getDataValidations: () => [],
    clearDataValidations: () => {},
    setDataValidation: () => {},
    setDataValidations: () => {},
  });

  const makeSheet = (tab) => ({
    getName: () => tab.name,
    setName: (n) => { tab.name = n; },
    getSheetId: () => 1,
    getParent: () => ss,
    getLastRow: () => tab.rows.length,
    getMaxRows: () => Math.max(tab.rows.length + 10, 50),
    getLastColumn: () => tab.rows[0]?.length || 0,
    getRange: (r, c, nr, nc) => {
      if (typeof r === "string") {
        const m = r.match(/^([A-Z]+)(\d+)$/);
        const colIdx = m[1].charCodeAt(0) - 64;
        const rowIdx = Number(m[2]);
        return makeRange(tab, rowIdx, colIdx, 1, 1);
      }
      return makeRange(tab, r, c, nr || 1, nc || 1);
    },
    hideRows: (rowIdx) => { tab.hiddenRows.add(rowIdx); },
    showRows: (rowIdx) => { tab.hiddenRows.delete(rowIdx); },
    isRowHiddenByUser: (rowIdx) => tab.hiddenRows.has(rowIdx),
    deleteRow: (rowIdx) => { tab.rows.splice(rowIdx - 1, 1); },
    insertRowsAfter: () => {},
    appendRow: (arr) => { tab.rows.push(arr.slice()); },
    setFrozenRows: () => {},
    setTabColor: () => {},
  });

  const ss = {
    getId: () => "mock-ss-id",
    getUrl: () => "https://docs.google.com/spreadsheets/d/mock",
    getSpreadsheetTimeZone: () => "Asia/Jakarta",
    getSheetByName: (name) => (tabs[name] ? makeSheet(tabs[name]) : null),
    insertSheet: (name) => {
      tabs[name] = { name, rows: [], hiddenRows: new Set(), formulas: {} };
      return makeSheet(tabs[name]);
    },
    toast: (msg, title) => toasts.push({ msg, title }),
  };

  const context = {
    console,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      flush: () => {},
      getUi: () => ({ alert: () => {}, ButtonSet: { OK: "OK" } }),
    },
    LockService: {
      getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: () => "",
        setProperty: () => {},
        getProperties: () => ({}),
      }),
    },
    Sheets: {
      Spreadsheets: {
        get: (_ssId, opts) => {
          const rangeStr = opts.ranges[0];
          const tabName = rangeStr.replace(/^'|'(!.*)?$/g, "").split("!")[0].replace(/^'|'$/g, "");
          const tab = tabs[tabName];
          const rowData = tab.rows.map((line) => ({
            values: line.map((v) => {
              if (v === "" || v === null || v === undefined) return {};
              if (typeof v === "number") return { effectiveValue: { numberValue: v }, formattedValue: String(v) };
              if (typeof v === "boolean") return { effectiveValue: { boolValue: v }, formattedValue: String(v) };
              return { effectiveValue: { stringValue: String(v) }, formattedValue: String(v) };
            }),
          }));
          const rowMetadata = tab.rows.map((_, idx) => ({
            hiddenByUser: tab.hiddenRows.has(idx + 1),
            hiddenByFilter: false,
          }));
          return { sheets: [{ data: [{ rowData, rowMetadata }] }] };
        },
      },
    },
    importFromD1: (tableName, offset = 0, limit = 500) => {
      const list = d1[tableName] || [];
      return {
        success: true,
        result: list.slice(offset, offset + limit),
        total: list.length,
        offset,
        limit,
      };
    },
    exportToD1: (action, table, headers, rows, isFirstChunk) => {
      exportedBatches.push({ action, table, headers, rows, isFirstChunk });
      const objs = rows.map((r) => {
        const o = {};
        headers.forEach((h, i) => { o[h] = r[i]; });
        return o;
      });
      if (action === "replace") {
        d1[table] = isFirstChunk ? objs : (d1[table] || []).concat(objs);
      } else {
        const key = headers[0];
        const map = new Map((d1[table] || []).map((r) => [String(r[key]), r]));
        objs.forEach((o) => map.set(String(o[key]), o));
        d1[table] = Array.from(map.values());
      }
      return { success: true };
    },
  };

  vm.createContext(context);
  for (const file of GS_FILES) {
    const code = readFileSync(resolve(GS_DIR, file), "utf8");
    vm.runInContext(code, context, { filename: file });
  }

  return { context, tabs, d1, toasts, exportedBatches, ss, makeSheet };
}

function defaultTabs({ bpRows, ruleRows, soalRows } = {}) {
  const bpHeaders = ["id_jenis", "nama_ujian", "durasi_detik", "rule_komposisi", "status_aktif", "fixed_questions"];
  const ruleHeaders = ["id_jenis", "kategori", "jumlah", "kesulitan", "budget_detik", "skoring"];
  const soalHeaders = [
    "id", "kategori", "kesulitan", "soal",
    "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e",
    "kunci_jawaban", "penjelasan_jawaban",
    "alasan_a", "alasan_b", "alasan_c", "alasan_d", "alasan_e",
    "status_aktif",
  ];
  return {
    t_blueprint_ujian: {
      headers: bpHeaders,
      rows: bpRows || [["TO-1", "Tryout 1", 3600, '[{"kategori":"TWK","jumlah":4,"kesulitan":"50%:<5,50%:5-10","budget_detik":20,"skoring":"MUTLAK:5:0"}]', 1, 0]],
    },
    rule_komposisi__t_blueprint_ujian: {
      headers: ruleHeaders,
      rows: ruleRows || [["TO-1", "TWK", 4, "50%:<5,50%:5-10", 20, "MUTLAK:5:0"]],
    },
    t_bank_soal: {
      headers: soalHeaders,
      rows: soalRows || [
        [1, "TWK/Nasionalisme", 2, "Soal 1?", "A1", "B1", "C1", "D1", "E1", "A", "Bahasan 1", "a", "b", "c", "d", "e", 1],
        [2, "TWK/Nasionalisme", 4, "Soal 2?", "A2", "B2", "C2", "D2", "E2", "B", "Bahasan 2", "a", "b", "c", "d", "e", 1],
        [3, "TWK/Nasionalisme", 6, "Soal 3?", "A3", "B3", "C3", "D3", "E3", "C", "Bahasan 3", "a", "b", "c", "d", "e", 1],
        [4, "TWK/Nasionalisme", 8, "Soal 4?", "A4", "B4", "C4", "D4", "E4", "D", "Bahasan 4", "a", "b", "c", "d", "e", 1],
      ],
    },
    log_perubahan: {
      headers: ["waktu", "sheet", "kunci", "kolom", "nilai_lama", "nilai_baru"],
      rows: [],
    },
  };
}

function rowsToD1Objects(tab) {
  return tab.rows.map((r) => {
    const o = {};
    tab.headers.forEach((h, i) => { o[h] = r[i]; });
    return o;
  });
}

// One active TWK question for a rule that wants 4: short (a warning), but not empty.
// Removing or moving that question leaves the section empty, which is what blocks.
const ONE_SOAL = [[1, "TWK/Nasionalisme", 2, "Soal 1?", "A1", "B1", "C1", "D1", "E1", "A", "Bahasan 1", "a", "b", "c", "d", "e", 1]];

describe("Google Apps Script CMS stock guards", () => {
  it("findHealthIssues_ blocks empty sections, only warns about short bands, ignores fixed_questions", () => {
    const bandShortTabs = defaultTabs({
      soalRows: [
        [1, "TWK", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1],
        [2, "TWK", 6, "S2", "a", "b", "c", "d", "e", "B", "p", "a", "b", "c", "d", "e", 1],
        [3, "TWK", 7, "S3", "a", "b", "c", "d", "e", "C", "p", "a", "b", "c", "d", "e", 1],
        [4, "TWK", 8, "S4", "a", "b", "c", "d", "e", "D", "p", "a", "b", "c", "d", "e", 1],
      ],
    });
    const env1 = createSheetEnv(bandShortTabs);
    const h1 = env1.context.findHealthIssues_();
    assert.deepEqual(Array.from(h1.issues), []);
    assert.ok(h1.warnings.some((i) => i.includes("kesulitan di bawah 5 kurang 1")), `Got: ${JSON.stringify(h1.warnings)}`);

    const emptyTabs = defaultTabs({ soalRows: [[1, "TIU", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1]] });
    const h0 = createSheetEnv(emptyTabs).context.findHealthIssues_();
    assert.ok(h0.issues.some((i) => i.includes("TWK: belum ada soal aktif")), `Got: ${JSON.stringify(h0.issues)}`);

    const fixedExcessTabs = defaultTabs({
      bpRows: [["TO-1", "Tryout 1", 3600, "[]", 1, 1]],
      soalRows: [
        [1, "TWK", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1],
        [2, "TWK", 4, "S2", "a", "b", "c", "d", "e", "B", "p", "a", "b", "c", "d", "e", 1],
        [3, "TWK", 6, "S3", "a", "b", "c", "d", "e", "C", "p", "a", "b", "c", "d", "e", 1],
        [4, "TWK", 8, "S4", "a", "b", "c", "d", "e", "D", "p", "a", "b", "c", "d", "e", 1],
        [5, "TWK", 9, "S5", "a", "b", "c", "d", "e", "E", "p", "a", "b", "c", "d", "e", 1],
      ],
    });
    const env2 = createSheetEnv(fixedExcessTabs);
    const h2 = env2.context.findHealthIssues_();
    // fixed_questions no longer needs an exact 1:1 match: 5 active for jumlah 4 is fine.
    assert.deepEqual(Array.from(h2.issues), []);
  });

  it("retireQuestions_ and retireQuestionIds block retiring when an active section would be empty, and allow shortages", () => {
    const env = createSheetEnv(defaultTabs({
      soalRows: [
        [1, "TWK/Nasionalisme", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1],
        [2, "TWK/Nasionalisme", 3, "S2", "a", "b", "c", "d", "e", "B", "p", "a", "b", "c", "d", "e", 1],
        [3, "TWK/Nasionalisme", 4, "S3", "a", "b", "c", "d", "e", "C", "p", "a", "b", "c", "d", "e", 1],
        [4, "TWK/Nasionalisme", 6, "S4", "a", "b", "c", "d", "e", "D", "p", "a", "b", "c", "d", "e", 1],
        [5, "TWK/Nasionalisme", 8, "S5", "a", "b", "c", "d", "e", "E", "p", "a", "b", "c", "d", "e", 1],
        [6, "TWK/Nasionalisme", 9, "S6", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 0],
      ],
    }));

    // Retiring draft #6 is allowed.
    const retiredDraft = env.context.retireQuestionIds(["6"]);
    assert.deepEqual(Array.from(retiredDraft), []);
    assert.ok(env.tabs.t_bank_soal.hiddenRows.has(7));

    // Retiring every active question empties the section: blocked.
    assert.throws(() => env.context.retireQuestions_(["1", "2", "3", "4", "5"]), /Tryout 1/);
    assert.equal(env.tabs.t_bank_soal.rows[4][16], 1);

    // Retiring #1 leaves the section short but not empty: allowed.
    const retiredSpare = env.context.retireQuestions_(["1"]);
    assert.deepEqual(Array.from(retiredSpare), ["1"]);
    assert.equal(env.tabs.t_bank_soal.rows[1][16], 0);
  });

  it("saveQuestion blocks moving the only active question out of an active section, allows kesulitan changes", () => {
    const env = createSheetEnv(defaultTabs({ soalRows: ONE_SOAL }));

    // Changing kesulitan from 2 -> 7 only shifts the difficulty mix: allowed.
    env.context.saveQuestion({
          id: 1,
          kategori: "TWK/Nasionalisme",
          kesulitan: 7,
          soal: "Soal 1?",
          opsi_a: "A1", opsi_b: "B1", opsi_c: "C1", opsi_d: "D1", opsi_e: "E1",
          kunci_jawaban: "A",
          penjelasan_jawaban: "Bahasan 1",
        });
    assert.equal(env.tabs.t_bank_soal.rows[1][2], 7);

    // Moving it to TIU leaves TWK with no active question: blocked.
    assert.throws(
      () =>
        env.context.saveQuestion({
          id: 1,
          kategori: "TIU",
          kesulitan: 2,
          soal: "Soal 1?",
          opsi_a: "A1", opsi_b: "B1", opsi_c: "C1", opsi_d: "D1", opsi_e: "E1",
          kunci_jawaban: "A",
          penjelasan_jawaban: "Bahasan 1",
        }),
      /Tryout 1/,
    );
    assert.equal(env.tabs.t_bank_soal.rows[1][1], "TWK/Nasionalisme");

    // Editing soal text only (without changing kategori or kesulitan) succeeds.
    env.context.saveQuestion({
      id: 1,
      kategori: "TWK/Nasionalisme",
      kesulitan: 7,
      soal: "Soal 1 revisi teks?",
      opsi_a: "A1", opsi_b: "B1", opsi_c: "C1", opsi_d: "D1", opsi_e: "E1",
      kunci_jawaban: "A",
      penjelasan_jawaban: "Bahasan 1",
    });
    assert.equal(env.tabs.t_bank_soal.rows[1][3], "Soal 1 revisi teks?");
  });

  it("approveQuestions and restoreQuestionIds allow more questions than jumlah on a fixed_questions paket", () => {
    const env = createSheetEnv(defaultTabs({
      bpRows: [["TO-1", "Tryout 1", 3600, "[]", 1, 1]],
      soalRows: [
        [1, "TWK", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1],
        [2, "TWK", 4, "S2", "a", "b", "c", "d", "e", "B", "p", "a", "b", "c", "d", "e", 1],
        [3, "TWK", 6, "S3", "a", "b", "c", "d", "e", "C", "p", "a", "b", "c", "d", "e", 1],
        [4, "TWK", 8, "S4", "a", "b", "c", "d", "e", "D", "p", "a", "b", "c", "d", "e", 1],
        [5, "TWK", 3, "S5", "a", "b", "c", "d", "e", "E", "p", "a", "b", "c", "d", "e", 0],
      ],
    }));

    env.context.approveQuestions(["5"]);
    assert.equal(env.tabs.t_bank_soal.rows[5][16], 1);
  });

  it("updateRows_ rejects webhook edits that empty an active section, allows raising jumlah", () => {
    const env = createSheetEnv(defaultTabs({ soalRows: ONE_SOAL }));
    // t_bank_soal update resets status_aktif=0 for review, which would leave TWK with no active question.
    assert.throws(
      () =>
        env.context.updateRows_({
          sheet: "t_bank_soal",
          updates: [{ key: { id: 1 }, set: { soal: "Ubah teks" } }],
        }),
      /Tryout 1/,
    );
    assert.equal(env.tabs.t_bank_soal.rows[1][16], 1);

    // Raising jumlah from 4 -> 6 only makes the tryout shorter than asked: allowed.
    env.context.updateRows_({
      sheet: "rule_komposisi__t_blueprint_ujian",
      updates: [{ key: { id_jenis: "TO-1", kategori: "TWK" }, set: { jumlah: 6 } }],
    });
    assert.equal(env.tabs.rule_komposisi__t_blueprint_ujian.rows[1][2], 6);
  });

  it("publish.js and agentActions.js guard full and partial (--ids) exports against D1 and sheet stock", () => {
    const initTabs = defaultTabs({
      soalRows: [
        [1, "TWK/Nasionalisme", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 0], // retired in sheet
        [5, "TWK/Nasionalisme", 3, "S5", "a", "b", "c", "d", "e", "E", "p", "a", "b", "c", "d", "e", 1], // replacement active in sheet, not yet in D1
      ],
    });
    // D1 currently has only #1 active (no #5 yet).
    const d1Seed = {
      t_blueprint_ujian: rowsToD1Objects(initTabs.t_blueprint_ujian),
      t_bank_soal: rowsToD1Objects({
        headers: initTabs.t_bank_soal.headers,
        rows: [
          [1, "TWK/Nasionalisme", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1],
        ],
      }),
    };

    const env = createSheetEnv(initTabs, d1Seed);

    // Partial export of ONLY #1 (retired) without #5 (replacement) must be blocked!
    const previewPartial = env.context.previewTable_("t_bank_soal", ["1"], ["t_bank_soal"], {});
    assert.ok(previewPartial.blocked.includes("Tryout 1"), `Expected partial block, got: ${previewPartial.blocked}`);
    const pubPartial = env.context.publishChanges(["t_bank_soal"], ["1"]);
    assert.equal(pubPartial[0].ok, false);
    assert.equal(env.exportedBatches.length, 0);

    // Direct sendTable_ with partial _partialIds=['1'] also throws before exportToD1.
    const rawData = env.context.onlyRows_(env.context.getSheetDataForExport("t_bank_soal"), ["1"]);
    assert.throws(() => env.context.sendTable_("t_bank_soal", rawData, "test"), /Tryout 1/);
    assert.equal(env.exportedBatches.length, 0);

    // Partial export with BOTH #1 and #5 succeeds (D1 keeps one active)!
    const pubBoth = env.context.publishChanges(["t_bank_soal"], ["1", "5"]);
    assert.equal(pubBoth[0].ok, true);
    assert.equal(env.exportedBatches.length, 1);
  });

  it("blocks exporting t_blueprint_ujian before t_bank_soal has the required questions in D1", () => {
    const initTabs = defaultTabs();
    // D1 has empty t_bank_soal.
    const env = createSheetEnv(initTabs, { t_blueprint_ujian: [], t_bank_soal: [] });

    const preview = env.context.getPublishPreview(["t_blueprint_ujian"]);
    assert.ok(preview[0].blocked.includes("Tryout 1"), `Expected block when D1 soal empty, got: ${preview[0].blocked}`);

    const pub = env.context.publishChanges(["t_blueprint_ujian"]);
    assert.equal(pub[0].ok, false);
    assert.equal(env.exportedBatches.length, 0);
  });

  it("allows exporting deactivated t_blueprint_ujian + retired t_bank_soal together in agentAction_", () => {
    const initTabs = defaultTabs({
      bpRows: [["TO-1", "Tryout 1", 3600, "[]", 0, 0]],
      soalRows: [
        [1, "TWK/Nasionalisme", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 0],
        [2, "TWK/Nasionalisme", 4, "S2", "a", "b", "c", "d", "e", "B", "p", "a", "b", "c", "d", "e", 0],
        [3, "TWK/Nasionalisme", 6, "S3", "a", "b", "c", "d", "e", "C", "p", "a", "b", "c", "d", "e", 0],
        [4, "TWK/Nasionalisme", 8, "S4", "a", "b", "c", "d", "e", "D", "p", "a", "b", "c", "d", "e", 0],
      ],
    });
    const d1Seed = {
      t_blueprint_ujian: [
        { id_jenis: "TO-1", nama_ujian: "Tryout 1", durasi_detik: 3600, rule_komposisi: '[{"kategori":"TWK","jumlah":4,"kesulitan":"50%:<5,50%:5-10"}]', status_aktif: 1, fixed_questions: 0 },
      ],
      t_bank_soal: [
        { id: 1, kategori: "TWK/Nasionalisme", kesulitan: 2, status_aktif: 1 },
        { id: 2, kategori: "TWK/Nasionalisme", kesulitan: 4, status_aktif: 1 },
        { id: 3, kategori: "TWK/Nasionalisme", kesulitan: 6, status_aktif: 1 },
        { id: 4, kategori: "TWK/Nasionalisme", kesulitan: 8, status_aktif: 1 },
      ],
    };
    const env = createSheetEnv(initTabs, d1Seed);

    // Exporting t_bank_soal alone is blocked while TO-1 is still active in D1.
    const solo = env.context.previewTable_("t_bank_soal", null, ["t_bank_soal"], {});
    assert.ok(solo.blocked.includes("Tryout 1"));

    // Exporting both together succeeds, and exports t_blueprint_ujian before t_bank_soal!
    const res = env.context.agentAction_({ action: "export", tables: ["t_bank_soal", "t_blueprint_ujian"] });
    assert.equal(res.ok, true);
    assert.equal(res.tables.every((t) => !t.error && !t.blocked), true);
    assert.equal(env.exportedBatches[0].table, "t_blueprint_ujian");
    assert.equal(env.exportedBatches[1].table, "t_bank_soal");
  });

  it("onEdit reverts manual single-cell edits in t_bank_soal that empty an active section", () => {
    const env = createSheetEnv(defaultTabs({ soalRows: ONE_SOAL }));
    const sheet = env.ss.getSheetByName("t_bank_soal");
    // Simulate user changing row 2, status_aktif (col 17) from 1 -> 0.
    env.tabs.t_bank_soal.rows[1][16] = 0;
    env.context.onEdit({
      source: env.ss,
      range: sheet.getRange(2, 17, 1, 1),
      oldValue: "1",
    });
    // Should be reverted back to 1 and toasted!
    assert.equal(env.tabs.t_bank_soal.rows[1][16], 1);
    assert.ok(env.toasts.some((t) => t.msg.includes("Tryout 1")));
  });

  it("skips active stock checks for segera_hadir = 1 blueprints in stockGuard.js", () => {
    const tabs = defaultTabs({
      bpRows: [["TO-1", "Tryout Segera Hadir", 3600, "[]", 1, 0, 1]],
      soalRows: [[1, "TIU", 2, "S1", "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", 1]],
    });
    tabs.t_blueprint_ujian.headers.push("segera_hadir");
    const env = createSheetEnv(tabs);
    const h = env.context.findHealthIssues_();
    assert.deepEqual(Array.from(h.issues), []);
    const preview = env.context.previewTable_("t_blueprint_ujian", null, ["t_blueprint_ujian"], {});
    assert.equal(preview.blocked, "");
  });
});

describe("Delete by ticking hapus", () => {
  const withHapus = (rows) => {
    const tabs = defaultTabs({ soalRows: rows.map((r) => r.slice(0, 17)) });
    tabs.t_bank_soal.headers = tabs.t_bank_soal.headers.concat(["hapus"]);
    tabs.t_bank_soal.rows = rows.map((r) => r.slice());
    return tabs;
  };
  const soalRow = (id, status, hapus) => [id, "TWK/Nasionalisme", 2, `S${id}`, "a", "b", "c", "d", "e", "A", "p", "a", "b", "c", "d", "e", status, hapus];

  it("leaves ticked rows and the hapus column out of the export", () => {
    const env = createSheetEnv(withHapus([soalRow(1, 1, false), soalRow(2, 1, true), soalRow(3, 1, false), soalRow(4, 1, false), soalRow(5, 0, false)]));
    const data = env.context.getSheetDataForExport("t_bank_soal");
    assert.equal(data.headers.includes("hapus"), false);
    assert.deepEqual(Array.from(data.rows, (r) => r[0]), ["1", "3", "4", "5"]);
    assert.deepEqual(Array.from(data.flagged, (f) => f.key), ["2"]);
    const kept = env.context.getSheetDataForExport("t_bank_soal", ["2"]);
    assert.deepEqual(Array.from(kept.rows, (r) => r[0]), ["1", "2", "3", "4", "5"]);
  });

  it("the dialog button ticks hapus, refusing a question used in tryout history, and can untick", () => {
    const env = createSheetEnv(withHapus([soalRow(1, 1, false), soalRow(2, 1, false)]));
    env.context.usedInHistory_ = (_t, ids) => ids.filter((id) => id === "1");
    assert.throws(() => env.context.deleteQuestion("1"), /dipakai di riwayat/);
    env.context.deleteQuestion("2"); // active is fine: no "nonaktifkan dulu"
    assert.equal(env.tabs.t_bank_soal.rows[2][17], true);
    env.context.deleteQuestion("2", true);
    assert.equal(env.tabs.t_bank_soal.rows[2][17], false);
  });

  it("Kirim deletes unused ticked rows from the app and the sheet, keeps used ones", () => {
    const env = createSheetEnv(withHapus([soalRow(1, 1, false), soalRow(2, 1, false), soalRow(3, 1, false), soalRow(4, 1, false), soalRow(6, 0, true), soalRow(7, 0, true)]),
      { t_bank_soal: [{ id: 6 }, { id: 7 }] });
    env.context.usedInHistory_ = (_t, ids) => ids.filter((id) => id === "7");
    const removedFromApp = [];
    env.context.deleteUnusedFromApp_ = (_t, ids) => { removedFromApp.push(...ids); return { deleted: ids, used: [] }; };
    const preview = env.context.getPublishPreview(["t_bank_soal"])[0];
    assert.deepEqual(Array.from(preview.toDelete), ["6"]);
    assert.match(preview.flagWarn, /7/);
    const res = env.context.publishChanges(["t_bank_soal"], null, ["t_bank_soal"]);
    assert.match(res[0].text, /1 soal dihapus/);
    assert.deepEqual(removedFromApp, ["6"]);
    const ids = env.tabs.t_bank_soal.rows.slice(1).map((r) => String(r[0]));
    assert.equal(ids.includes("6"), false);
    assert.equal(ids.includes("7"), true);
  });
});
