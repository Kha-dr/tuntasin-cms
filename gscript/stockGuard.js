/**
 * Shared stock-sufficiency guards for active t_blueprint_ujian against t_bank_soal.
 * Mirrors tuntasin/src/lib/server/services/sessionService.ts (generateSession):
 *   - kategori match: exact or "<ruleKategori>/..."
 *   - kesulitan bands: N%:<x, >x, a-b, x with Math.round((pct / 100) * jumlah)
 *   - fixed_questions = 1: exact 1:1 on total jumlah and every kesulitan band
 */

function str_(v) {
  return v === null || v === undefined ? "" : String(v).trim();
}

function isTruthyFlag_(v) {
  if (v === true) return true;
  const s = str_(v);
  return s === "1" || s.toUpperCase() === "TRUE";
}

function isActiveReadyBlueprint_(bp) {
  return Boolean(bp && isTruthyFlag_(bp.status_aktif) && !isTruthyFlag_(bp.segera_hadir));
}

function matchesKategori_(soalKat, ruleKat) {
  const sk = str_(soalKat);
  const rk = str_(ruleKat);
  return Boolean(rk) && (sk === rk || sk.indexOf(rk + "/") === 0);
}

function isFiniteKesulitan_(v) {
  const s = str_(v);
  return s !== "" && isFinite(Number(s));
}

// Same rules as cli/validate.mjs parseKesulitan (copied from the app's generateSession).
function parseKesulitan_(text) {
  const raw = str_(text);
  if (!raw) return { error: "kesulitan kosong" };
  const bands = [];
  const parts = raw.split(",").map((p) => p.trim());
  for (let i = 0; i < parts.length; i++) {
    const m = parts[i].match(/^(\d+)%:(.+)$/);
    if (!m) return { error: `"${parts[i]}" bukan format N%:kondisi` };
    const c = m[2].trim();
    let test;
    if (/^(>=|<=|=>|=<)/.test(c)) {
      return { error: `"${c}" tidak didukung (gunakan rentang seperti 8-10, tanpa >= atau <=)` };
    } else if (/^<\d+$/.test(c)) {
      const n = Number(c.slice(1));
      test = (k) => k < n;
    } else if (/^>\d+$/.test(c)) {
      const n = Number(c.slice(1));
      test = (k) => k > n;
    } else if (/^\d+-\d+$/.test(c)) {
      const ab = c.split("-").map(Number);
      if (ab[0] > ab[1]) return { error: `"${c}": angka awal lebih besar dari akhir` };
      test = (k) => k >= ab[0] && k <= ab[1];
    } else if (/^\d+$/.test(c)) {
      const n = Number(c);
      test = (k) => k === n;
    } else {
      return { error: `"${c}" harus <x, >x, a-b, atau x (tanpa >= atau <=)` };
    }
    bands.push({ pct: Number(m[1]), cond: c, test: test });
  }
  const total = bands.reduce((a, b) => a + b.pct, 0);
  if (total !== 100) return { error: `total persentase ${total}%, harus 100%` };
  return { bands: bands };
}

function parseRuleKomposisiJson_(raw) {
  const s = str_(raw);
  if (!s) return { rules: [] };
  try {
    const parsed = JSON.parse(s);
    if (!Array.isArray(parsed)) return { error: "rule_komposisi bukan array JSON" };
    return { rules: parsed };
  } catch (e) {
    return { error: `rule_komposisi JSON tidak valid (${e.message})` };
  }
}

/** "<4" -> "di bawah 4", "8-10" -> "8 sampai 10". */
function kesulitanText_(cond) {
  const c = str_(cond);
  if (c.charAt(0) === "<") return `di bawah ${c.slice(1)}`;
  if (c.charAt(0) === ">") return `di atas ${c.slice(1)}`;
  return c.replace("-", " sampai ");
}

/**
 * Stock issues as a short list per paket, duplicates removed:
 *   • SKD CPNS 2026 Edisi 2
 *     - SKD/EDISI02/TWK/Integritas: perlu 2 soal aktif, ada 0
 */
function formatStockIssues_(issues) {
  const groups = new Map();
  const other = [];
  (issues || []).forEach((m) => {
    const r = /^Tryout AKTIF "(.+?)":? (.*?)\.?$/.exec(m);
    if (!r) return other.push(m);
    if (!groups.has(r[1])) groups.set(r[1], []);
    if (groups.get(r[1]).indexOf(r[2]) === -1) groups.get(r[1]).push(r[2]);
  });
  const MAX = 8;
  const blocks = Array.from(groups).map(([label, list]) => {
    const more = list.length > MAX ? `\n   - dan ${list.length - MAX} kekurangan lain` : "";
    return `• ${label} (aktif)\n${list.slice(0, MAX).map((x) => `   - ${x}`).join("\n")}${more}`;
  });
  return blocks.concat(other).join("\n");
}

/**
 * Evaluates one rule against active soal.
 * Returns { kategori, jumlah, isFixed, totalHave, totalFailed, totalMsg, bands: [{ pct, cond, need, have, failed, msg }] }.
 */
function evaluateSingleRuleStock_(rule, activeSoal, fixedQuestions) {
  const kat = str_(rule.kategori);
  const jumlah = Number(rule.jumlah);
  // fixed_questions no longer needs an exact 1:1 match: a fixed paket follows the same
  // rule as any other (only an empty section blocks). The flag is kept for the app.
  const isFixed = false;
  if (!kat) return { error: "kategori kosong" };
  if (!(jumlah > 0) || Math.round(jumlah) !== jumlah) {
    return { error: `${kat}: jumlah soal kosong atau bukan angka bulat` };
  }
  const parsed = parseKesulitan_(rule.kesulitan);
  if (parsed.error) return { error: `${kat}: format kesulitan salah (${parsed.error})` };

  const inCat = activeSoal.filter((q) => matchesKategori_(q.kategori, kat));
  const totalHave = inCat.length;
  // Blocks only what breaks the tryout: an empty section, or a fixed paket that is not 1:1.
  // Fewer questions than jumlah, or a short difficulty band, is a warning: the app gives a
  // shorter tryout / fills the band from other levels of the same kategori.
  const totalFailed = isFixed ? totalHave !== jumlah : totalHave === 0;
  const totalShort = !isFixed && totalHave > 0 && totalHave < jumlah;
  const totalMsg = isFixed
    ? `${kat}: harus tepat ${jumlah} soal aktif (soal tetap), ada ${totalHave}`
    : `${kat}: belum ada soal aktif`;
  const shortMsg = `${kat}: ${totalHave} dari ${jumlah} soal aktif, tryout jadi lebih pendek`;

  const bands = parsed.bands.map((b) => {
    const need = Math.round((b.pct / 100) * jumlah);
    const have = inCat.filter((q) => isFiniteKesulitan_(q.kesulitan) && b.test(Number(q.kesulitan))).length;
    const short = have < need;
    const msg = `${kat}: kesulitan ${kesulitanText_(b.cond)} kurang ${need - have} soal, diisi tingkat lain`;
    return { pct: b.pct, cond: b.cond, need: need, have: have, failed: false, short: short, msg: msg };
  });

  return {
    kategori: kat,
    jumlah: jumlah,
    isFixed: isFixed,
    totalHave: totalHave,
    totalFailed: totalFailed,
    totalShort: totalShort,
    totalMsg: totalMsg,
    shortMsg: shortMsg,
    bands: bands,
  };
}

/**
 * Shared by examBuilder.js (shortSections_) and agentActions.js (setExamActive_, replaceExamSections_).
 */
function evaluateSectionsStock_(sections, activeSoal, fixedQuestions) {
  if (!sections || !sections.length) return ["paket belum punya bagian soal"];
  const out = [];
  sections.forEach((x) => {
    const ev = evaluateSingleRuleStock_(x, activeSoal, fixedQuestions);
    if (ev.error) {
      out.push(ev.error);
      return;
    }
    if (ev.totalFailed) {
      out.push(ev.totalMsg);
      return;
    }
    ev.bands.forEach((b) => {
      if (b.failed) out.push(b.msg);
    });
  });
  return out;
}

function blueprintLabel_(bp) {
  const id = str_(bp.id_jenis);
  const nama = str_(bp.nama_ujian);
  return nama.replace(/\s+/g, " ") || id;
}

/**
 * Checks all active blueprints (`status_aktif = 1`) against `soalRows` (all or active).
 * `rules` is an array of rule rows with `id_jenis` (or bp may embed `_parsedRules`).
 */
function findActiveBlueprintStockIssues_(blueprints, rules, soalRows) {
  const activeSoal = (soalRows || []).filter((q) => str_(q.id) && isTruthyFlag_(q.status_aktif));
  const issues = [];
  (blueprints || []).forEach((bp) => {
    const id = str_(bp.id_jenis);
    if (!id || !isActiveReadyBlueprint_(bp)) return;
    const label = blueprintLabel_(bp);
    if (bp._rulesError) {
      issues.push(`Tryout AKTIF "${label}": ${bp._rulesError}.`);
      return;
    }
    const own = bp._parsedRules || (rules || []).filter((r) => str_(r.id_jenis) === id);
    if (!own.length) {
      issues.push(`Tryout AKTIF "${label}": belum punya bagian soal, pengguna yang membukanya akan mendapat error.`);
      return;
    }
    const isFixed = isTruthyFlag_(bp.fixed_questions);
    own.forEach((r) => {
      const ev = evaluateSingleRuleStock_(r, activeSoal, isFixed);
      if (ev.error) {
        issues.push(`Tryout AKTIF "${label}": ${ev.error}.`);
        return;
      }
      if (ev.totalFailed) {
        issues.push(`Tryout AKTIF "${label}": ${ev.totalMsg}.`);
        return;
      }
      ev.bands.forEach((b) => {
        if (b.failed) issues.push(`Tryout AKTIF "${label}": ${b.msg}.`);
      });
    });
  });
  return issues;
}

/** Shortages that do not block sending, per active paket: shown in previews and the health check. */
function findActiveBlueprintStockWarnings_(blueprints, rules, soalRows) {
  const activeSoal = (soalRows || []).filter((q) => str_(q.id) && isTruthyFlag_(q.status_aktif));
  const out = [];
  (blueprints || []).forEach((bp) => {
    const id = str_(bp.id_jenis);
    if (!id || !isActiveReadyBlueprint_(bp) || bp._rulesError) return;
    const label = blueprintLabel_(bp);
    const own = bp._parsedRules || (rules || []).filter((r) => str_(r.id_jenis) === id);
    const isFixed = isTruthyFlag_(bp.fixed_questions);
    own.forEach((r) => {
      const ev = evaluateSingleRuleStock_(r, activeSoal, isFixed);
      if (ev.error || ev.totalFailed) return;
      if (ev.totalShort) out.push(`Tryout AKTIF "${label}": ${ev.shortMsg}.`);
      else ev.bands.forEach((b) => { if (b.short && !isFixed) out.push(`Tryout AKTIF "${label}": ${b.msg}.`); });
    });
  });
  return out;
}

function didStockRegress_(isFixed, need, beforeEval, beforeFixed, beforeNeed, beforeHave, afterHave) {
  if (isFixed ? afterHave === need : afterHave >= need) return false;
  if (!beforeEval || beforeEval.error) return true;
  const beforeFailed = beforeFixed ? beforeHave !== beforeNeed : beforeHave < beforeNeed;
  if (!beforeFailed) return true;
  if (afterHave < need && afterHave < beforeHave) return true;
  if (isFixed && afterHave > need && afterHave > beforeHave) return true;
  if (need > beforeNeed && afterHave < need) return true;
  return false;
}

/**
 * Compares beforeData and afterData ({ blueprints, rules, soal }) and returns Indonesian
 * error messages if any active blueprint in afterData loses required stock or breaks 1:1.
 */
function findBlueprintStockRegressionIssues_(beforeData, afterData) {
  const beforeActive = (beforeData.soal || []).filter((q) => str_(q.id) && isTruthyFlag_(q.status_aktif));
  const afterActive = (afterData.soal || []).filter((q) => str_(q.id) && isTruthyFlag_(q.status_aktif));
  const beforeBpMap = new Map();
  (beforeData.blueprints || []).forEach((bp) => {
    const id = str_(bp.id_jenis);
    if (id) beforeBpMap.set(id, bp);
  });

  const issues = [];
  (afterData.blueprints || []).forEach((bp) => {
    const id = str_(bp.id_jenis);
    if (!id || !isActiveReadyBlueprint_(bp)) return;
    const label = blueprintLabel_(bp);
    const afterRules = bp._parsedRules || (afterData.rules || []).filter((r) => str_(r.id_jenis) === id);
    const beforeBp = beforeBpMap.get(id);
    const beforeActiveBp = isActiveReadyBlueprint_(beforeBp);
    const beforeRules = beforeBp
      ? (beforeBp._parsedRules || (beforeData.rules || []).filter((r) => str_(r.id_jenis) === id))
      : [];

    if (!afterRules.length) {
      if (!beforeActiveBp || beforeRules.length > 0) {
        issues.push(`Tryout AKTIF "${label}": belum punya bagian soal, pengguna yang membukanya akan mendapat error.`);
      }
      return;
    }

    const isFixed = isTruthyFlag_(bp.fixed_questions);
    const beforeFixed = beforeBp ? isTruthyFlag_(beforeBp.fixed_questions) : false;

    afterRules.forEach((rule) => {
      const ev = evaluateSingleRuleStock_(rule, afterActive, isFixed);
      if (ev.error) {
        issues.push(`Tryout AKTIF "${label}": ${ev.error}.`);
        return;
      }
      const matchingBeforeRule = beforeActiveBp
        ? beforeRules.find((r) => str_(r.kategori) === ev.kategori)
        : null;
      const beforeEval = matchingBeforeRule
        ? evaluateSingleRuleStock_(matchingBeforeRule, beforeActive, beforeFixed)
        : null;

      if (ev.totalFailed && didStockRegress_(isFixed, ev.jumlah, beforeEval, beforeFixed, beforeEval ? beforeEval.jumlah : 0, beforeEval ? beforeEval.totalHave : 0, ev.totalHave)) {
        const prev = beforeEval ? ` (sebelumnya ${beforeEval.totalHave})` : "";
        issues.push(`Tryout AKTIF "${label}": ${ev.totalMsg}${prev}.`);
      }
      ev.bands.forEach((b, idx) => {
        if (!b.failed) return;
        const bb = beforeEval && !beforeEval.error && beforeEval.bands[idx];
        const sameBand = bb && bb.pct === b.pct && bb.cond === b.cond ? bb : null;
        if (didStockRegress_(isFixed, b.need, sameBand ? beforeEval : null, beforeFixed, sameBand ? sameBand.need : 0, sameBand ? sameBand.have : 0, b.have)) {
          const prev = sameBand ? ` (sebelumnya ${sameBand.have})` : "";
          issues.push(`Tryout AKTIF "${label}": ${b.msg}${prev}.`);
        }
      });
    });
  });

  return issues;
}

function assertNoActiveBlueprintRegression_(beforeData, afterData, actionLabel) {
  const issues = findBlueprintStockRegressionIssues_(beforeData, afterData);
  if (issues.length) {
    const prefix = actionLabel || "Perubahan ditolak";
    throw new Error(`${prefix}:
${formatStockIssues_(issues)}`);
  }
}

function readBlueprintGuardState_(ss) {
  const bpSh = getTab_(ss, "t_blueprint_ujian");
  const ruleSh = getTab_(ss, "rule_komposisi__t_blueprint_ujian");
  const soalSh = getTab_(ss, "t_bank_soal");
  // Rows ticked `hapus` are deleted on the next send: count them as gone.
  const blueprints = bpSh ? readTable_(bpSh).rows.filter((r) => str_(r.id_jenis) && !isTruthyFlag_(r.hapus)) : [];
  const rules = ruleSh ? readTable_(ruleSh).rows.filter((r) => str_(r.id_jenis)) : [];
  const soal = soalSh ? readTable_(soalSh).rows.filter((r) => str_(r.id) && !isTruthyFlag_(r.hapus)) : [];
  return { blueprints: blueprints, rules: rules, soal: soal };
}

/** Preview text for Paket Tryout: shortages that are sent anyway. "" when none. */
function stockWarningText_(ss) {
  const st = readBlueprintGuardState_(ss);
  const w = findActiveBlueprintStockWarnings_(st.blueprints, st.rules, st.soal);
  return w.length ? `Bisa dikirim, tapi perlu diketahui:\n${formatStockIssues_(w)}` : "";
}

function assertQuestionStatusChangeSafe_(ss, ids, newStatus, actionLabel) {
  const state = readBlueprintGuardState_(ss);
  const want = new Set((ids || []).map((x) => str_(x)).filter(Boolean));
  const afterSoal = state.soal.map((q) => (want.has(str_(q.id)) ? Object.assign({}, q, { status_aktif: newStatus }) : q));
  assertNoActiveBlueprintRegression_(state, { blueprints: state.blueprints, rules: state.rules, soal: afterSoal }, actionLabel);
}

function assertQuestionEditSafe_(ss, id, patch) {
  const state = readBlueprintGuardState_(ss);
  const targetId = str_(id);
  const afterSoal = state.soal.map((q) => (str_(q.id) === targetId ? Object.assign({}, q, patch) : q));
  assertNoActiveBlueprintRegression_(state, { blueprints: state.blueprints, rules: state.rules, soal: afterSoal }, "Belum bisa menyimpan perubahan soal");
}

function assertWebhookUpdatesSafe_(ss, sheetName, plan, values, headers) {
  if (sheetName !== "t_bank_soal" && sheetName !== "t_blueprint_ujian" && sheetName !== "rule_komposisi__t_blueprint_ujian") {
    return;
  }
  const state = readBlueprintGuardState_(ss);
  const statusCol = headers.indexOf("status_aktif");

  const applyToRows = (rows, matchKey) => {
    const byRow = new Map();
    plan.forEach((p) => byRow.set(p.row + 1, p));
    return rows.map((r) => {
      const p = byRow.get(r._row);
      if (!p) return r;
      const next = Object.assign({}, r, p.set);
      if (statusCol !== -1) next.status_aktif = 0;
      return next;
    });
  };

  const afterState = {
    blueprints: sheetName === "t_blueprint_ujian" ? applyToRows(state.blueprints) : state.blueprints,
    rules: sheetName === "rule_komposisi__t_blueprint_ujian" ? applyToRows(state.rules) : state.rules,
    soal: sheetName === "t_bank_soal" ? applyToRows(state.soal) : state.soal,
  };
  assertNoActiveBlueprintRegression_(state, afterState, `Perubahan di ${tabTitle_(sheetName)} dibatalkan`);
}

function rowsToObjects_(headers, rows) {
  return (rows || []).map((row) => {
    const obj = {};
    (headers || []).forEach((h, i) => {
      if (h) obj[h] = row[i];
    });
    return obj;
  });
}

function readD1TableAll_(tableName, d1Cache) {
  if (d1Cache && d1Cache[tableName]) return d1Cache[tableName];
  const all = [];
  for (let offset = 0; ; ) {
    const res = importFromD1(tableName, offset, 500);
    const batch = (res && res.result) || [];
    for (let i = 0; i < batch.length; i++) all.push(batch[i]);
    offset += batch.length;
    if (!batch.length || offset >= (res.total || 0)) break;
  }
  if (d1Cache) d1Cache[tableName] = all;
  return all;
}

function hydrateD1Blueprints_(d1Blueprints) {
  return (d1Blueprints || []).map((bp) => {
    const parsed = parseRuleKomposisiJson_(bp.rule_komposisi);
    return Object.assign({}, bp, {
      _parsedRules: parsed.rules || [],
      _rulesError: parsed.error || "",
    });
  });
}

function mergeUpsertSoal_(baseSoal, incomingSoal) {
  const byId = new Map();
  (baseSoal || []).forEach((q) => {
    const id = str_(q.id);
    if (id) byId.set(id, q);
  });
  (incomingSoal || []).forEach((q) => {
    const id = str_(q.id);
    if (id) byId.set(id, q);
  });
  return Array.from(byId.values());
}

/**
 * Checks whether exporting `table` (optionally limited to `partialIds` on t_bank_soal,
 * and optionally paired with `batchTables`) leaves active blueprints healthy in sheet & D1.
 * Returns "" if safe, or an Indonesian error message.
 */
function exportBlueprintBlockReason_(table, data, partialIds, batchTables, d1Cache) {
  if (table !== "t_bank_soal" && table !== "t_blueprint_ujian") return "";
  const batch = Array.isArray(batchTables) && batchTables.length ? batchTables : [table];
  const ids = partialIds && partialIds.length ? partialIds.map(str_).filter(Boolean) : (data._partialIds || null);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheetState = readBlueprintGuardState_(ss);

  const sheetSoalObjs = table === "t_bank_soal"
    ? rowsToObjects_(data.headers, data._allRows || data.rows)
    : sheetState.soal;
  const sheetBpObjs = table === "t_blueprint_ujian"
    ? rowsToObjects_(data.headers, data.rows)
    : sheetState.blueprints;
  const sheetRuleObjs = sheetState.rules;

  if (table === "t_bank_soal" && ids && ids.length) {
    const sheetById = new Map(sheetSoalObjs.map((q) => [str_(q.id), q]));
    const missing = ids.filter((id) => !sheetById.has(id));
    if (missing.length) {
      return `Soal id ${missing.join(", ")} tidak ditemukan di Bank Soal.`;
    }
    const d1Bp = hydrateD1Blueprints_(readD1TableAll_("t_blueprint_ujian", d1Cache));
    const d1Soal = readD1TableAll_("t_bank_soal", d1Cache);
    const pickedRows = ids.map((id) => sheetById.get(id));

    const beforeD1 = { blueprints: d1Bp, rules: [], soal: d1Soal };
    const afterD1 = {
      blueprints: batch.includes("t_blueprint_ujian") ? sheetBpObjs : d1Bp,
      rules: batch.includes("t_blueprint_ujian") ? sheetRuleObjs : [],
      soal: mergeUpsertSoal_(d1Soal, pickedRows),
    };
    const d1Regressions = findBlueprintStockRegressionIssues_(beforeD1, afterD1);
    if (d1Regressions.length) {
      return `Soal ${ids.join(", ")} belum bisa dikirim sendiri. Paket aktif di aplikasi akan kekurangan soal:
${formatStockIssues_(d1Regressions)}
Kirim bersama soal penggantinya, atau jangan nonaktifkan soal tersebut.`;
    }
    return "";
  }

  // Full export of t_bank_soal or t_blueprint_ujian:
  // 1. Sheet state for active blueprints must be healthy.
  const sheetIssues = findActiveBlueprintStockIssues_(sheetBpObjs, sheetRuleObjs, sheetSoalObjs);
  if (sheetIssues.length) {
    return `Paket aktif di sheet belum punya cukup soal. Tambah atau aktifkan soal ini, atau nonaktifkan paketnya dulu:
${formatStockIssues_(sheetIssues)}`;
  }

  // 2. Resulting D1 state after this export must also be healthy.
  const d1Bp = hydrateD1Blueprints_(readD1TableAll_("t_blueprint_ujian", d1Cache));
  const d1Soal = readD1TableAll_("t_bank_soal", d1Cache);
  const afterD1Blueprints = batch.includes("t_blueprint_ujian") ? sheetBpObjs : d1Bp;
  const afterD1Rules = batch.includes("t_blueprint_ujian") ? sheetRuleObjs : [];
  const afterD1Soal = batch.includes("t_bank_soal") ? mergeUpsertSoal_(d1Soal, sheetSoalObjs) : d1Soal;

  const d1Issues = findActiveBlueprintStockIssues_(afterD1Blueprints, afterD1Rules, afterD1Soal);
  if (d1Issues.length) {
    const hint = table === "t_blueprint_ujian" && !batch.includes("t_bank_soal")
      ? " Kirim Bank Soal (t_bank_soal) terlebih dahulu atau bersamaan."
      : table === "t_bank_soal" && !batch.includes("t_blueprint_ujian")
        ? " Jika paket baru dinonaktifkan di sheet, kirim Paket Tryout (t_blueprint_ujian) terlebih dahulu atau bersamaan."
        : "";
    return `Kalau dikirim sekarang, paket aktif di aplikasi akan kekurangan soal:
${formatStockIssues_(d1Issues)}${hint ? `
${hint.trim()}` : ""}`;
  }
  return "";
}

function assertExportAllowed_(table, data, batchTables, d1Cache) {
  const reason = exportBlueprintBlockReason_(table, data, data && data._partialIds, batchTables, d1Cache);
  if (reason) throw new Error(reason);
}

function parseSheetEditOldValue_(raw) {
  const s = String(raw);
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function guardManualStockEdit_(e, sheet, tableName, watchedCols) {
  const r = e.range;
  const width = sheet.getLastColumn();
  if (width < 1) return;
  const headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
  const touchesWatched = watchedCols.some((c) => {
    const col = headers.indexOf(c) + 1;
    return col > 0 && r.getColumn() <= col && r.getLastColumn() >= col;
  });
  if (!touchesWatched) return;

  const ss = sheet.getParent();
  if (r.getNumRows() === 1 && r.getNumColumns() === 1) {
    const colName = headers[r.getColumn() - 1];
    if (!colName || watchedCols.indexOf(colName) === -1) return;
    const afterState = readBlueprintGuardState_(ss);
    const prevVal = e.oldValue !== undefined ? parseSheetEditOldValue_(e.oldValue) : "";
    const rowNum = r.getRow();
    const restoreRow = (rows) =>
      rows.map((row) => (row._row === rowNum ? Object.assign({}, row, { [colName]: prevVal }) : row));
    const beforeState = {
      blueprints: tableName === "t_blueprint_ujian" ? restoreRow(afterState.blueprints) : afterState.blueprints,
      rules: tableName === "rule_komposisi__t_blueprint_ujian" ? restoreRow(afterState.rules) : afterState.rules,
      soal: tableName === "t_bank_soal" ? restoreRow(afterState.soal) : afterState.soal,
    };
    const regressions = findBlueprintStockRegressionIssues_(beforeState, afterState);
    if (regressions.length) {
      if (prevVal === "") r.clearContent();
      else r.setValue(prevVal);
      e.source.toast("Perubahan dibatalkan: " + regressions.join(" "), "Stok Soal Blueprint Aktif", 10);
    }
    return;
  }

  const state = readBlueprintGuardState_(ss);
  const issues = findActiveBlueprintStockIssues_(state.blueprints, state.rules, state.soal);
  if (issues.length) {
    e.source.toast(`${issues[0].replace(/^Tryout AKTIF /, "")}${issues.length > 1 ? ` (+${issues.length - 1} lainnya, lihat Pengaturan → Cek kesehatan sekarang)` : ""}`, "Paket aktif kekurangan soal", 10);
  }
}
