// Deterministic checks for the sheet CMS. Rules mirror the tuntasin app:
//   kesulitan parsing: tuntasin/src/lib/server/services/sessionService.ts (generateSession)
//   skoring parsing:   tuntasin/src/lib/scoring.ts (getScoringInfo, parseGradasiPoints)

export const SOAL = "t_bank_soal";
export const BLUEPRINT = "t_blueprint_ujian";
export const RULE = "rule_komposisi__t_blueprint_ujian";
export const PAKET = "t_paket_ujian";

// Columns a draft must not set (assigned by the webhook or computed by formulas).
export const SERVER_COLUMNS = {
  [SOAL]: ["id", "status_aktif"],
  [BLUEPRINT]: ["rule_komposisi", "status_aktif"],
  [RULE]: [],
  [PAKET]: [],
  t_promo: [],
  t_referral_config: [],
  t_blogs: [],
  t_sla: [],
  t_archetype_rules: ["status_aktif"],
  t_insight_rules: ["status_aktif"],
};

// Columns that identify a row for an update. They cannot be changed by one.
export const KEY_COLUMNS = {
  [SOAL]: ["id"],
  [BLUEPRINT]: ["id_jenis"],
  [RULE]: ["id_jenis", "kategori"],
  [PAKET]: ["id_paket"],
  t_promo: ["id"],
  t_referral_config: ["id"],
  t_blogs: ["id_blog"],
  t_sla: ["id"],
  t_archetype_rules: ["id"],
  t_insight_rules: ["id"],
};

const SOAL_REQUIRED = [
  "kategori", "kesulitan", "soal",
  "opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e",
  "kunci_jawaban", "penjelasan_jawaban",
  "alasan_a", "alasan_b", "alasan_c", "alasan_d", "alasan_e",
];
const OPTION_COLS = ["opsi_a", "opsi_b", "opsi_c", "opsi_d", "opsi_e"];
const OPTION_PREFIX = /^\s*\(?[A-Ea-e][.)]\s+/;

const str = (v) => (v === null || v === undefined ? "" : String(v).trim());
const isInt = (v) => /^-?\d+$/.test(str(v));
const isFiniteKesulitan = (v) => {
  const s = str(v);
  return s !== "" && Number.isFinite(Number(s));
};
export const isActive = (row) => str(row?.status_aktif) === "1" || str(row?.status_aktif).toUpperCase() === "TRUE";
export const isComingSoon = (row) => str(row?.segera_hadir) === "1" || str(row?.segera_hadir).toUpperCase() === "TRUE";
const needsStock = (bp) => isActive(bp) && !isComingSoon(bp);
const normText = (s) => str(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// Same stem with different options is legitimate (e.g. picture questions), so compare both.
const soalKey = (r) => (str(r.soal) ? normText([r.soal, ...OPTION_COLS.map((c) => r[c])].join(" ")) : "");

export const matchesKategori = (soalKategori, ruleKategori) =>
  soalKategori === ruleKategori || soalKategori.startsWith(ruleKategori + "/");

/** Parses "75%:<8,25%:8-10". Returns { bands, error }. */
export function parseKesulitan(raw) {
  const text = str(raw);
  if (!text) return { error: "kesulitan is empty" };
  const bands = [];
  for (const part of text.split(",").map((s) => s.trim())) {
    const m = part.match(/^(\d+)%:(.+)$/);
    if (!m) return { error: `"${part}" is not N%:condition` };
    const cond = m[2].trim();
    let test;
    if (/^(>=|<=|=>|=<)/.test(cond)) {
      return { error: `"${cond}": >= and <= are not supported (app reads ">=8" as ">8"). Use a range like 8-10` };
    } else if (/^<\d+$/.test(cond)) {
      const n = Number(cond.slice(1)); test = (k) => k < n;
    } else if (/^>\d+$/.test(cond)) {
      const n = Number(cond.slice(1)); test = (k) => k > n;
    } else if (/^\d+-\d+$/.test(cond)) {
      const [a, b] = cond.split("-").map(Number);
      if (a > b) return { error: `"${cond}": range min is greater than max` };
      test = (k) => k >= a && k <= b;
    } else if (/^\d+$/.test(cond)) {
      const n = Number(cond); test = (k) => k === n;
    } else {
      return { error: `"${cond}" is not one of <x, >x, a-b, x` };
    }
    bands.push({ pct: Number(m[1]), cond, test });
  }
  const total = bands.reduce((s, b) => s + b.pct, 0);
  if (total !== 100) return { error: `percentages total ${total}%, must be 100%` };
  return { bands };
}

/** Returns "MUTLAK" | "GRADASI" | null. */
export function parseSkoring(raw) {
  const s = str(raw);
  if (/^MUTLAK(:-?\d+:-?\d+)?$/.test(s)) return "MUTLAK";
  if (/^GRADASI(:\d+:\d+:\d+:\d+:\d+)?$/.test(s)) return "GRADASI";
  return null;
}

function keyType(raw) {
  const s = str(raw).toUpperCase();
  if (/^[A-E]$/.test(s)) return "MUTLAK";
  const parts = s.split(",").map((p) => p.trim());
  if (parts.length === 5 && parts.every((p) => /^[A-E]$/.test(p)) && new Set(parts).size === 5) {
    return "GRADASI";
  }
  return null;
}

function evaluateRuleStock(bp, ruleRow, activeSoal, pendingSoal = []) {
  const kat = str(ruleRow.kategori);
  const jumlah = Number(ruleRow.jumlah);
  const k = parseKesulitan(ruleRow.kesulitan);
  if (!kat || !isInt(ruleRow.jumlah) || jumlah <= 0 || k.error) return null;
  // fixed_questions no longer needs an exact 1:1 match (same rule as stockGuard.js).
  const isFixed = false;
  const inCat = activeSoal.filter((s) => matchesKategori(str(s.kategori), kat));
  const pending = pendingSoal.filter((s) => matchesKategori(str(s.kategori), kat)).length;
  const pendingNote = pending ? ` (+${pending} pending review)` : "";
  const totalHave = inCat.length;
  // Same rule as the sheet (stockGuard.js): only an empty section (or a fixed paket that is
  // not 1:1) blocks. A short section or difficulty band is fine: the app gives a shorter
  // tryout or fills the band from other levels. sheet:coverage still lists what to write.
  const totalFailed = isFixed ? totalHave !== jumlah : totalHave === 0;
  const totalDetail = isFixed
    ? `requires exact 1:1 (${jumlah} questions), found ${totalHave} active${pendingNote} -> fixed_questions must match rule 1:1`
    : `has no active questions${pendingNote} -> the section would be empty`;
  const totalShort = !isFixed && totalHave > 0 && totalHave < jumlah;
  const shortDetail = `needs ${jumlah} questions, only ${totalHave} active${pendingNote} -> session will be shorter (allowed)`;
  const bands = k.bands.map((b) => {
    const need = Math.round((b.pct / 100) * jumlah);
    const have = inCat.filter((s) => isFiniteKesulitan(s.kesulitan) && b.test(Number(s.kesulitan))).length;
    const short = !isFixed && have < need;
    const detail = `needs ${need}, only ${have} active${pendingNote} -> filled from other levels (allowed)`;
    return { pct: b.pct, cond: b.cond, need, have, failed: false, short, detail };
  });
  return {
    id: str(bp.id_jenis),
    namaUjian: str(bp.nama_ujian),
    kategori: kat,
    jumlah,
    isFixed,
    pending,
    pendingNote,
    totalHave,
    totalFailed,
    totalDetail,
    totalShort,
    shortDetail,
    bands,
  };
}

function didMetricRegress(isFixed, need, beforeEval, beforeHave, afterHave) {
  if (isFixed ? afterHave === need : afterHave >= need) return false;
  if (!beforeEval) return true;
  const beforeFailed = isFixed ? beforeHave !== need : beforeHave < need;
  if (!beforeFailed) return true;
  if (afterHave < need && afterHave < beforeHave) return true;
  if (isFixed && afterHave > need && afterHave > beforeHave) return true;
  return false;
}

function snapshotTableRows(snapshot, name) {
  const sheet = snapshot?.sheets?.[name];
  if (!sheet) return [];
  const key = sheet.headers?.[0];
  // Rows ticked `hapus` are deleted on the next send from the sheet: treat them as gone.
  const flagged = (r) => ["1", "TRUE"].includes(str(r.hapus).toUpperCase());
  return (sheet.rows ?? []).filter((r) => (!key || str(r[key]) !== "") && !flagged(r));
}

/**
 * Simulates retiring `ids` (setting status_aktif = 0) against all active blueprints.
 * Returns { unknownIds, issues }.
 */
export function simulateRetire(snapshot, ids) {
  const wanted = [...new Set((ids ?? []).map((x) => str(x)).filter(Boolean))];
  const soalRows = snapshotTableRows(snapshot, SOAL);
  const bpRows = snapshotTableRows(snapshot, BLUEPRINT);
  const ruleRows = snapshotTableRows(snapshot, RULE);

  const byId = new Map(soalRows.map((r) => [str(r.id), r]));
  const unknownIds = wanted.filter((id) => !byId.has(id));
  const wantedSet = new Set(wanted);

  const beforeActive = soalRows.filter(isActive);
  const afterActive = soalRows.filter((r) => !wantedSet.has(str(r.id)) && isActive(r));
  const pendingAfter = soalRows.filter((r) => wantedSet.has(str(r.id)) || !isActive(r));

  const issues = [];
  for (const bp of bpRows) {
    if (!needsStock(bp)) continue;
    const idJenis = str(bp.id_jenis);
    const bpLabel = str(bp.nama_ujian) ? `${idJenis} (${str(bp.nama_ujian)})` : idJenis;
    const ownRules = ruleRows.filter((r) => str(r.id_jenis) === idJenis);
    for (const ruleRow of ownRules) {
      const beforeEval = evaluateRuleStock(bp, ruleRow, beforeActive);
      const afterEval = evaluateRuleStock(bp, ruleRow, afterActive, pendingAfter);
      if (!afterEval) continue;
      if (afterEval.totalFailed && didMetricRegress(afterEval.isFixed, afterEval.jumlah, beforeEval, beforeEval?.totalHave ?? 0, afterEval.totalHave)) {
        const modeNote = afterEval.isFixed ? " (fixed_questions 1:1)" : "";
        issues.push({
          id_jenis: idJenis,
          kategori: afterEval.kategori,
          type: "total",
          need: afterEval.jumlah,
          beforeHave: beforeEval.totalHave,
          afterHave: afterEval.totalHave,
          message: `Blueprint aktif ${bpLabel} · aturan "${afterEval.kategori}"${modeNote}: butuh ${afterEval.jumlah} soal aktif, tersisa ${afterEval.totalHave} (sebelumnya ${beforeEval.totalHave})`,
        });
      }
      for (let i = 0; i < afterEval.bands.length; i++) {
        const ab = afterEval.bands[i];
        const bb = beforeEval?.bands?.[i];
        if (ab.failed && didMetricRegress(afterEval.isFixed, ab.need, beforeEval, bb?.have ?? 0, ab.have)) {
          const modeNote = afterEval.isFixed ? " (fixed_questions 1:1)" : "";
          issues.push({
            id_jenis: idJenis,
            kategori: afterEval.kategori,
            type: "band",
            band: `${ab.pct}%:${ab.cond}`,
            need: ab.need,
            beforeHave: bb.have,
            afterHave: ab.have,
            message: `Blueprint aktif ${bpLabel} · aturan "${afterEval.kategori}" band ${ab.pct}%:${ab.cond}${modeNote}: butuh ${ab.need} soal aktif, tersisa ${ab.have} (sebelumnya ${bb.have})`,
          });
        }
      }
    }
  }
  return { unknownIds, issues };
}

/**
 * Checks whether active blueprints in `snapshot` have sufficient active questions
 * before exporting `t_bank_soal` or `t_blueprint_ujian`.
 */
export function checkExportCapacity(snapshot, { tables = [], ids } = {}) {
  const scope = tables?.length ? tables : [SOAL, BLUEPRINT];
  const touchesContent = scope.includes(SOAL) || scope.includes(BLUEPRINT);
  if (!touchesContent) return { errors: [] };

  const soalRows = snapshotTableRows(snapshot, SOAL);
  const bpRows = snapshotTableRows(snapshot, BLUEPRINT);
  const ruleRows = snapshotTableRows(snapshot, RULE);
  const errors = [];

  if (ids?.length) {
    const soalById = new Map(soalRows.map((r) => [str(r.id), r]));
    const missing = ids.filter((id) => !soalById.has(str(id)));
    if (missing.length) {
      errors.push(`t_bank_soal: id ${missing.join(", ")} tidak ditemukan di sheet`);
      return { errors };
    }
    // Partial export: block only if an exported inactive/changed question leaves an active blueprint short in the sheet.
    const activeSoal = soalRows.filter(isActive);
    const pendingSoal = soalRows.filter((r) => !isActive(r));
    const pickedInactive = ids.map((id) => soalById.get(str(id))).filter((r) => r && !isActive(r));
    if (!pickedInactive.length) return { errors };
    for (const bp of bpRows) {
      if (!needsStock(bp)) continue;
      const idJenis = str(bp.id_jenis);
      const bpLabel = str(bp.nama_ujian) ? `${idJenis} (${str(bp.nama_ujian)})` : idJenis;
      const ownRules = ruleRows.filter((r) => str(r.id_jenis) === idJenis);
      for (const ruleRow of ownRules) {
        const ev = evaluateRuleStock(bp, ruleRow, activeSoal, pendingSoal);
        if (!ev) continue;
        const touchesRule = pickedInactive.some((q) => matchesKategori(str(q.kategori), ev.kategori));
        if (!touchesRule) continue;
        if (ev.totalFailed) {
          errors.push(`Blueprint aktif ${bpLabel} · "${ev.kategori}": ${ev.totalDetail}`);
        } else {
          for (const b of ev.bands) {
            if (b.failed) errors.push(`Blueprint aktif ${bpLabel} · "${ev.kategori}" band ${b.pct}%:${b.cond}: ${b.detail}`);
          }
        }
      }
    }
    return { errors };
  }

  const activeSoal = soalRows.filter(isActive);
  const pendingSoal = soalRows.filter((r) => !isActive(r));
  for (const bp of bpRows) {
    if (!needsStock(bp)) continue;
    const idJenis = str(bp.id_jenis);
    const bpLabel = str(bp.nama_ujian) ? `${idJenis} (${str(bp.nama_ujian)})` : idJenis;
    if (str(bp.rule_komposisi).startsWith("#")) {
      errors.push(`Blueprint aktif ${bpLabel}: kolom rule_komposisi error (${str(bp.rule_komposisi)})`);
      continue;
    }
    const ownRules = ruleRows.filter((r) => str(r.id_jenis) === idJenis);
    if (!ownRules.length) {
      errors.push(`Blueprint aktif ${bpLabel} tidak memiliki aturan soal (rule_komposisi = [])`);
      continue;
    }
    for (const ruleRow of ownRules) {
      const k = parseKesulitan(ruleRow.kesulitan);
      if (k.error) {
        errors.push(`Blueprint aktif ${bpLabel} · "${str(ruleRow.kategori)}": kesulitan tidak valid (${k.error})`);
        continue;
      }
      const ev = evaluateRuleStock(bp, ruleRow, activeSoal, pendingSoal);
      if (!ev) {
        errors.push(`Blueprint aktif ${bpLabel}: aturan tidak valid (${str(ruleRow.kategori)})`);
        continue;
      }
      if (ev.totalFailed) {
        errors.push(`Blueprint aktif ${bpLabel} · "${ev.kategori}": ${ev.totalDetail}`);
      } else {
        for (const b of ev.bands) {
          if (b.failed) errors.push(`Blueprint aktif ${bpLabel} · "${ev.kategori}" band ${b.pct}%:${b.cond}: ${b.detail}`);
        }
      }
    }
  }
  return { errors };
}

/**
 * snapshot: { sheets: { name: { headers, rows } } } from the webhook.
 * drafts: null to audit the snapshot itself, or { sheetName: [rowObjects] } of new
 *   rows, plus optional "updates": { sheetName: [{ <key columns>, set: {...} }] }.
 * Returns { errors, warnings, drafts, updates } with option prefixes stripped.
 */
export function validate(snapshot, drafts = null) {
  const errors = [];
  const warnings = [];
  const draftMode = drafts !== null;
  const origRows = {
    [SOAL]: snapshotTableRows(snapshot, SOAL),
    [BLUEPRINT]: snapshotTableRows(snapshot, BLUEPRINT),
    [RULE]: snapshotTableRows(snapshot, RULE),
  };
  // Copy row lists: updates swap an existing row for its edited version.
  const sheets = Object.fromEntries(
    Object.entries(snapshot.sheets).map(([n, s]) => [n, { ...s, rows: [...(s.rows ?? [])] }]),
  );
  const existing = (name) => (sheets[name]?.rows ?? []).filter((r) => str(r[sheets[name].headers[0]]) !== "");

  const clean = {};

  // ---- updates: edited existing rows are checked exactly like new drafts
  const updatesIn = draftMode ? drafts.updates : undefined;
  if (updatesIn !== undefined && (typeof updatesIn !== "object" || Array.isArray(updatesIn))) {
    errors.push(`updates: must be an object of { sheetName: [ ... ] }`);
  } else if (updatesIn) {
    for (const [name, list] of Object.entries(updatesIn)) {
      if (!(name in KEY_COLUMNS)) {
        errors.push(`updates.${name}: editing this sheet is not allowed`);
        continue;
      }
      if (!Array.isArray(list)) {
        errors.push(`updates.${name}: must be an array`);
        continue;
      }
      const keys = KEY_COLUMNS[name];
      const headers = sheets[name]?.headers ?? [];
      list.forEach((u, i) => {
        const where = `updates.${name}[${i}]`;
        const missingKey = keys.filter((k) => str(u?.[k]) === "");
        if (missingKey.length) return errors.push(`${where}: needs ${missingKey.join(" and ")} to find the row`);
        if (!u.set || typeof u.set !== "object" || !Object.keys(u.set).length) return errors.push(`${where}: "set" must list the columns to change`);
        const blocked = keys.concat(
          u.allowStatus ? SERVER_COLUMNS[name].filter((c) => c !== "status_aktif") : SERVER_COLUMNS[name]
        );
        const keyDesc = keys.map((k) => `${k}=${str(u[k])}`).join(", ");
        const bad = Object.keys(u.set).filter((c) => !headers.includes(c) || blocked.includes(c));
        if (bad.length) return errors.push(`${where} (${keyDesc}): cannot change ${bad.map((c) => `"${c}"`).join(", ")}`);
        const rows = sheets[name].rows;
        const extraKeys =
          name === RULE && str(u.kesulitan) !== "" ? keys.concat(["kesulitan"]) : keys;
        const matches =
          str(u._row) !== ""
            ? rows.filter((r) => String(r._row) === str(u._row) && extraKeys.every((k) => str(r[k]) === str(u[k])))
            : rows.filter((r) => extraKeys.every((k) => str(r[k]) === str(u[k])));
        if (matches.length !== 1) return errors.push(`${where} (${keyDesc}): ${matches.length ? "matches several rows" : "no such row"}`);
        const orig = matches[0];
        rows.splice(rows.indexOf(orig), 1);
        const keyObj = Object.fromEntries(keys.map((k) => [k, orig[k]]));
        if (str(u._row) !== "") keyObj._row = Number(u._row);
        if (name === RULE && str(u.kesulitan) !== "") keyObj.kesulitan = orig.kesulitan;
        const merged = { ...orig, ...u.set, _label: `${name} update (${keyDesc})`, _draft: true, _update: true, _setCols: Object.keys(u.set), _key: keyObj };
        if (headers.includes("status_aktif") && !u.allowStatus) merged.status_aktif = 0;
        (clean[name] ||= []).push(merged);
      });
    }
  }

  if (draftMode) {
    for (const name of Object.keys(drafts)) {
      if (name === "updates") continue;
      if (!(name in SERVER_COLUMNS)) {
        errors.push(`${name}: drafts for this sheet are not allowed (allowed: ${Object.keys(SERVER_COLUMNS).join(", ")})`);
        continue;
      }
      if (!Array.isArray(drafts[name])) {
        errors.push(`${name}: must be an array of row objects`);
        continue;
      }
      (clean[name] ||= []).push(...drafts[name].map((r, i) => ({ ...r, _label: `${name} draft #${i + 1}`, _draft: true })));
    }
  }

  const label = (name, r) => r._label ?? `${name} row ${r._row}`;
  const rowsToCheck = (name) => (draftMode ? clean[name] ?? [] : existing(name));
  const all = (name) => existing(name).concat(clean[name] ?? []);
  // Problems in existing rows never block a push of new drafts.
  const crossIssue = (msg, blocking) => (blocking && !draftMode ? errors : warnings).push(msg);

  // ---- column checks on drafts
  for (const name of Object.keys(clean)) {
    const headers = sheets[name]?.headers ?? [];
    clean[name].forEach((r) => {
      if (r._update) return; // columns already checked against "set"
      for (const k of Object.keys(r)) {
        if (k.startsWith("_")) continue;
        if (!headers.includes(k)) errors.push(`${r._label}: unknown column "${k}"`);
        else if (SERVER_COLUMNS[name].includes(k)) {
          warnings.push(`${r._label}: "${k}" is ignored (set by the sheet)`);
          delete r[k];
        }
      }
    });
  }

  // ---- t_blueprint_ujian
  const bpIds = new Map();
  for (const r of all(BLUEPRINT)) {
    const id = str(r.id_jenis);
    if (bpIds.has(id) && (r._draft || !draftMode)) errors.push(`${label(BLUEPRINT, r)}: duplicate id_jenis "${id}"`);
    bpIds.set(id, r);
  }
  for (const r of rowsToCheck(BLUEPRINT)) {
    const L = label(BLUEPRINT, r);
    if (!str(r.id_jenis)) errors.push(`${L}: id_jenis is empty`);
    if (!str(r.nama_ujian)) errors.push(`${L}: nama_ujian is empty`);
    if (!isInt(r.durasi_detik) || Number(r.durasi_detik) <= 0) errors.push(`${L}: durasi_detik must be a positive integer`);
    if (!r._draft && !["0", "1"].includes(str(r.status_aktif))) errors.push(`${L}: status_aktif must be 0 or 1`);
    for (const flag of ["free_trial", "featured", "subscriber_only", "new", "fixed_questions", "segera_hadir"]) {
      if (str(r[flag]) !== "" && !["0", "1"].includes(str(r[flag]))) {
        errors.push(`${L}: ${flag} must be 0 or 1`);
      }
    }
  }

  // ---- rule_komposisi__t_blueprint_ujian
  const parsedRules = [];
  for (const r of all(RULE)) {
    const L = label(RULE, r);
    const report = r._draft || !draftMode;
    const push = (msg) => report && errors.push(`${L}: ${msg}`);
    // Sections may be written before their paket exists: the paket form offers them as
    // "create this paket". They are not sent to the app until a paket row uses them.
    if (!bpIds.has(str(r.id_jenis)) && report) warnings.push(`${L}: id_jenis "${str(r.id_jenis)}" has no paket yet (create it in Atur Paket Tryout; not sent until then)`);
    if (!str(r.kategori)) push("kategori is empty");
    if (!isInt(r.jumlah) || Number(r.jumlah) <= 0) push("jumlah must be a positive integer");
    if (r._draft && str(r.budget_detik) === "") r.budget_detik = 20; // default, the form does the same
    if (!isInt(r.budget_detik) || Number(r.budget_detik) < 0) push("budget_detik must be a non-negative integer");
    const k = parseKesulitan(r.kesulitan);
    if (k.error) push(`kesulitan: ${k.error}`);
    const type = parseSkoring(r.skoring);
    if (!type) push(`skoring "${str(r.skoring)}" must be MUTLAK, MUTLAK:x:y, GRADASI or GRADASI:a:b:c:d:e`);
    if (k.bands && report) {
      const covered = new Set();
      for (let d = 1; d <= 10; d++) if (k.bands.some((b) => b.test(d))) covered.add(d);
      if (covered.size === 0) warnings.push(`${L}: kesulitan "${str(r.kesulitan)}" matches no difficulty in 1-10`);
    }
    parsedRules.push({ row: r, id: str(r.id_jenis), kategori: str(r.kategori), jumlah: Number(r.jumlah), bands: k.bands, type });
  }

  for (const [id, r] of bpIds) {
    const hasRules = parsedRules.some((p) => p.id === id);
    if (hasRules) continue;
    if (r._draft && !(r._update && needsStock(r))) warnings.push(`${label(BLUEPRINT, r)}: "${id}" has no rules yet`);
    else if (needsStock(r)) {
      const target = r._draft || !draftMode ? errors : warnings;
      target.push(`${label(BLUEPRINT, r)}: active blueprint "${id}" has no rules (rule_komposisi = [])`);
    } else if (!draftMode) warnings.push(`${label(BLUEPRINT, r)}: inactive blueprint "${id}" has no rules`);
  }

  // ---- t_bank_soal
  const seenText = new Map();
  for (const r of existing(SOAL)) {
    const n = soalKey(r);
    if (!n) continue;
    if (seenText.has(n) && !draftMode) warnings.push(`${label(SOAL, r)}: same soal as ${label(SOAL, seenText.get(n))}`);
    else seenText.set(n, r);
  }
  const ids = new Set();
  if (!draftMode) {
    for (const r of existing(SOAL)) {
      const id = str(r.id);
      if (ids.has(id)) errors.push(`${label(SOAL, r)}: duplicate id ${id}`);
      ids.add(id);
    }
  }
  for (const r of rowsToCheck(SOAL)) {
    const L = label(SOAL, r);
    for (const c of SOAL_REQUIRED) if (!str(r[c])) errors.push(`${L}: ${c} is empty`);
    if (!isInt(r.kesulitan) || Number(r.kesulitan) < 1 || Number(r.kesulitan) > 10) {
      errors.push(`${L}: kesulitan "${str(r.kesulitan)}" must be an integer 1-10`);
    }
    if (!r._draft && !["0", "1"].includes(str(r.status_aktif))) errors.push(`${L}: status_aktif must be 0 or 1`);
    for (const c of OPTION_COLS) {
      if (OPTION_PREFIX.test(str(r[c]))) {
        if (r._draft) {
          r[c] = str(r[c]).replace(OPTION_PREFIX, "");
          warnings.push(`${L}: stripped letter prefix from ${c}`);
        } else {
          warnings.push(`${L}: ${c} starts with a letter prefix ("${str(r[c]).slice(0, 4)}")`);
        }
      }
    }
    const kt = keyType(r.kunci_jawaban);
    if (str(r.kunci_jawaban) && !kt) {
      errors.push(`${L}: kunci_jawaban "${str(r.kunci_jawaban)}" must be one letter A-E or 5 unique letters like B,A,E,C,D`);
    }
    const kat = str(r.kategori);
    const rules = parsedRules.filter((p) => p.kategori && matchesKategori(kat, p.kategori));
    const types = new Set(rules.map((p) => p.type).filter(Boolean));
    if (kat && rules.length === 0) {
      // A new question no rule picks up never reaches a student: block it and suggest the closest used kategori.
      const near = parsedRules.map((p) => p.kategori).find((k) => k && k.toLowerCase().replace(/\s+/g, "") === kat.toLowerCase().replace(/\s+/g, ""));
      // A new kategori for a paket that does not exist yet is fine (warning);
      // one that differs from a used kategori only in case or spaces is a typo (error).
      const msg = `${L}: kategori "${kat}" is not used by any paket yet${near ? ` (did you mean "${near}"?)` : ""}`;
      (r._draft && !r._update && near ? errors : warnings).push(msg);
    }
    if (r._draft) {
      const opts = OPTION_COLS.map((c) => str(r[c]).toLowerCase().replace(/\s+/g, " "));
      const dup = opts.findIndex((o, i) => o && opts.indexOf(o) !== i);
      if (dup >= 0) errors.push(`${L}: ${OPTION_COLS[dup]} has the same text as ${OPTION_COLS[opts.indexOf(opts[dup])]}`);
    }
    if (types.size > 1) warnings.push(`${L}: kategori "${kat}" is scored MUTLAK by some rules and GRADASI by others`);
    if (kt && types.size === 1 && !types.has(kt)) {
      errors.push(`${L}: kunci_jawaban is ${kt} style but kategori "${kat}" is scored ${[...types][0]}`);
    }
    if (r._draft) {
      const n = soalKey(r);
      if (n && seenText.has(n)) errors.push(`${L}: duplicate soal (same as ${label(SOAL, seenText.get(n))})`);
      else if (n) seenText.set(n, r);
    }
  }

  // ---- answer balance: a skewed key (e.g. 40% "C") lets students guess
  const letterShare = (rows) => {
    const counts = {};
    rows.forEach((r) => { const k = str(r.kunci_jawaban).toUpperCase(); if (/^[A-E]$/.test(k)) counts[k] = (counts[k] || 0) + 1; });
    const n = Object.values(counts).reduce((a, b) => a + b, 0);
    const [top, c] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] || [];
    return { n, top, share: n ? c / n : 0, counts };
  };
  const fmtCounts = (counts) => "ABCDE".split("").map((l) => `${l}:${counts[l] || 0}`).join(" ");
  const byKategori = new Map();
  all(SOAL).filter((r) => isActive(r) || r._draft).forEach((r) => {
    const k = str(r.kategori);
    if (k) byKategori.set(k, (byKategori.get(k) || []).concat(r));
  });
  for (const [kat, rows] of byKategori) {
    if (draftMode && !rows.some((r) => r._draft)) continue;
    const b = letterShare(rows);
    if (b.n >= 10 && b.share > 0.4) {
      warnings.push(`${SOAL}: in "${kat}", ${Math.round(b.share * 100)}% of answers are "${b.top}" (${fmtCounts(b.counts)}). Spread the correct letter more evenly.`);
    }
  }
  if (draftMode && clean[SOAL]) {
    const b = letterShare(clean[SOAL].filter((r) => !r._update));
    if (b.n >= 5 && b.share > 0.5) {
      warnings.push(`${SOAL} drafts: ${Math.round(b.share * 100)}% of the new answers are "${b.top}" (${fmtCounts(b.counts)}). Shuffle which option is correct.`);
    }
  }

  // ---- capacity: can generateSession() fill every rule from active questions?
  const activeSoal = all(SOAL).filter(isActive);
  const pendingSoal = all(SOAL).filter((r) => !isActive(r));
  const beforeActiveSoal = draftMode ? origRows[SOAL].filter(isActive) : [];
  const beforeBpById = draftMode ? new Map(origRows[BLUEPRINT].map((r) => [str(r.id_jenis), r])) : null;
  for (const p of parsedRules) {
    const bp = bpIds.get(p.id);
    if (!bp || !p.bands || !p.kategori || !(p.jumlah > 0)) continue;
    const relevant = !draftMode || bp._draft || p.row._draft || needsStock(bp);
    if (!relevant) continue;
    const L = label(RULE, p.row);
    const ev = evaluateRuleStock(bp, p.row, activeSoal, pendingSoal);
    if (!ev) continue;

    if (!draftMode) {
      if (ev.totalFailed) {
        crossIssue(`${L}: "${p.kategori}" ${ev.totalDetail}`, needsStock(bp));
        continue;
      }
      if (ev.totalShort) warnings.push(`${L}: "${p.kategori}" ${ev.shortDetail}`);
      else for (const b of ev.bands) if (b.short) warnings.push(`${L}: band ${b.pct}%:${b.cond} ${b.detail}`);
      continue;
    }

    const beforeBp = beforeBpById.get(p.id);
    const beforeRule = beforeBp && needsStock(beforeBp)
      ? origRows[RULE].find((r) => str(r.id_jenis) === p.id && str(r.kategori) === p.kategori)
      : null;
    const beforeEval = beforeBp && needsStock(beforeBp) && beforeRule
      ? evaluateRuleStock(beforeBp, beforeRule, beforeActiveSoal)
      : null;
    const forceError = Boolean(bp._draft || p.row._draft);
    const activeBp = needsStock(bp);

    if (!ev.totalFailed) {
      if (ev.totalShort) warnings.push(`${L}: "${p.kategori}" ${ev.shortDetail}`);
      else for (const b of ev.bands) if (b.short) warnings.push(`${L}: band ${b.pct}%:${b.cond} ${b.detail}`);
    }
    if (ev.totalFailed) {
      const regressed = activeBp && (forceError || didMetricRegress(ev.isFixed, ev.jumlah, beforeEval, beforeEval?.totalHave ?? 0, ev.totalHave));
      (regressed ? errors : warnings).push(`${L}: "${p.kategori}" ${ev.totalDetail}`);
    }
    for (let i = 0; i < ev.bands.length; i++) {
      const b = ev.bands[i];
      if (!b.failed) continue;
      const bb = beforeEval?.bands?.[i];
      const sameBand = bb && bb.pct === b.pct && bb.cond === b.cond ? bb : null;
      const regressed = activeBp && (forceError || didMetricRegress(ev.isFixed, b.need, sameBand ? beforeEval : null, sameBand?.have ?? 0, b.have));
      if (regressed || !ev.totalFailed) {
        (regressed ? errors : warnings).push(`${L}: band ${b.pct}%:${b.cond} ${b.detail}`);
      }
    }
  }

  // ---- t_paket_ujian (human-edited; audited only)
  if (!draftMode) {
    const pIds = new Set();
    let featured = 0;
    for (const r of existing(PAKET)) {
      const L = label(PAKET, r);
      if (pIds.has(str(r.id_paket))) errors.push(`${L}: duplicate id_paket "${str(r.id_paket)}"`);
      pIds.add(str(r.id_paket));
      for (const c of ["harga", "jangka_waktu_hari", "jangka_waktu_jam"]) {
        if (str(r[c]) !== "" && (!isInt(r[c]) || Number(r[c]) < 0)) errors.push(`${L}: ${c} must be a non-negative integer or empty`);
      }
      if (!isInt(r.kuota) || Number(r.kuota) < 1) {
        errors.push(`${L}: kuota must be an integer >= 1`);
      }
      if (isActive({ status_aktif: r.featured })) featured++;
    }
    if (featured > 1) errors.push(`${PAKET}: ${featured} packages have featured = 1 (max 1)`);

    // ---- t_archetype_rules & t_insight_rules (human/AI-edited; audited when present)
    const archCatchAllCols = [
      "min_accuracy", "max_accuracy", "min_avg_views", "max_avg_views",
      "min_efficiency", "max_efficiency", "min_change_rate", "max_change_rate",
      "min_second_half_share", "max_second_half_share",
    ];
    for (const table of ["t_archetype_rules", "t_insight_rules"]) {
      const seenIds = new Set();
      const rows = existing(table);
      let catchAllUrutan = Infinity;
      if (table === "t_archetype_rules") {
        for (const r of rows) {
          if (isActive(r) && archCatchAllCols.every((c) => str(r[c]) === "")) {
            catchAllUrutan = Math.min(catchAllUrutan, Number(r.urutan) || 100);
          }
        }
      }
      for (const r of rows) {
        const L = label(table, r);
        const rid = str(r.id);
        if (!rid) errors.push(`${L}: missing id`);
        else if (seenIds.has(rid)) errors.push(`${L}: duplicate id "${rid}"`);
        seenIds.add(rid);
        if (str(r.urutan) !== "" && !isInt(r.urutan)) errors.push(`${L}: urutan must be an integer`);
        if (table === "t_archetype_rules" && Number(r.urutan || 100) > catchAllUrutan) {
          warnings.push(`${L}: urutan ${r.urutan || 100} is after catch-all rule (${catchAllUrutan}) and will be shadowed`);
        }
        try {
          const v = JSON.parse(str(r.variants_json) || "[]");
          if (!Array.isArray(v) || v.length === 0) errors.push(`${L}: variants_json must be a non-empty JSON array`);
        } catch {
          errors.push(`${L}: variants_json is invalid JSON`);
        }
        if (table === "t_insight_rules") {
          const ct = str(r.condition_type) || "threshold";
          if (!["threshold", "blank", "first_correct_changed", "gradasi_downgrade", "left_page"].includes(ct)) {
            errors.push(`${L}: invalid condition_type "${ct}"`);
          }
          const mode = str(r.mode) || "ALL";
          if (!["ALL", "MUTLAK", "GRADASI"].includes(mode)) {
            errors.push(`${L}: invalid mode "${mode}"`);
          }
        }
      }
    }
  }

  const out = {};
  const updates = {};
  for (const [name, rows] of Object.entries(clean)) {
    const added = rows.filter((r) => !r._update).map(({ _label, _draft, ...rest }) => rest);
    if (added.length) out[name] = added;
    // Send only the requested columns, after clean-up (e.g. stripped prefixes).
    const edited = rows.filter((r) => r._update).map((r) => ({ key: r._key, set: Object.fromEntries(r._setCols.map((c) => [c, r[c]])) }));
    if (edited.length) updates[name] = edited;
  }
  return { errors, warnings, drafts: out, updates };
}
