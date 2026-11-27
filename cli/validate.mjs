// Deterministic checks for the sheet CMS. Rules mirror the tuntasin app:
//   kesulitan parsing: tuntasin/src/lib/server/services/sessionService.ts (generateSession)
//   skoring parsing:   tuntasin/src/routes/review/[id]/+page.svelte (getScoringInfo)

export const SOAL = "t_bank_soal";
export const BLUEPRINT = "t_blueprint_ujian";
export const RULE = "rule_komposisi__t_blueprint_ujian";
export const PAKET = "t_paket_ujian";

// Columns a draft must not set (assigned by the webhook or computed by formulas).
export const SERVER_COLUMNS = {
  [SOAL]: ["id", "status_aktif"],
  [BLUEPRINT]: ["rule_komposisi", "status_aktif"],
  [RULE]: [],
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
const isActive = (row) => str(row.status_aktif) === "1" || str(row.status_aktif).toUpperCase() === "TRUE";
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

/**
 * snapshot: { sheets: { name: { headers, rows } } } from the webhook.
 * drafts: null to audit the snapshot itself, or { sheetName: [rowObjects] } of new rows.
 * Returns { errors, warnings, drafts } where drafts has option prefixes stripped.
 */
export function validate(snapshot, drafts = null) {
  const errors = [];
  const warnings = [];
  const draftMode = drafts !== null;
  const sheets = snapshot.sheets;
  const existing = (name) => (sheets[name]?.rows ?? []).filter((r) => str(r[sheets[name].headers[0]]) !== "");

  const clean = {};
  if (draftMode) {
    for (const name of Object.keys(drafts)) {
      if (!(name in SERVER_COLUMNS)) {
        errors.push(`${name}: drafts for this sheet are not allowed (allowed: ${Object.keys(SERVER_COLUMNS).join(", ")})`);
        continue;
      }
      if (!Array.isArray(drafts[name])) {
        errors.push(`${name}: must be an array of row objects`);
        continue;
      }
      clean[name] = drafts[name].map((r, i) => ({ ...r, _label: `${name} draft #${i + 1}`, _draft: true }));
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
  }

  // ---- rule_komposisi__t_blueprint_ujian
  const parsedRules = [];
  for (const r of all(RULE)) {
    const L = label(RULE, r);
    const report = r._draft || !draftMode;
    const push = (msg) => report && errors.push(`${L}: ${msg}`);
    if (!bpIds.has(str(r.id_jenis))) push(`id_jenis "${str(r.id_jenis)}" has no row in ${BLUEPRINT} (orphan rule)`);
    if (!str(r.kategori)) push("kategori is empty");
    if (!isInt(r.jumlah) || Number(r.jumlah) <= 0) push("jumlah must be a positive integer");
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
    if (r._draft) warnings.push(`${label(BLUEPRINT, r)}: "${id}" has no rules yet`);
    else if (isActive(r)) crossIssue(`${label(BLUEPRINT, r)}: active blueprint "${id}" has no rules (rule_komposisi = [])`, true);
    else if (!draftMode) warnings.push(`${label(BLUEPRINT, r)}: inactive blueprint "${id}" has no rules`);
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
    if (kat && rules.length === 0) warnings.push(`${L}: kategori "${kat}" is not used by any rule`);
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

  // ---- capacity: can generateSession() fill every rule from active questions?
  const activeSoal = existing(SOAL).filter(isActive);
  const pendingSoal = all(SOAL).filter((r) => !isActive(r));
  for (const p of parsedRules) {
    const bp = bpIds.get(p.id);
    if (!bp || !p.bands || !p.kategori || !(p.jumlah > 0)) continue;
    const relevant = !draftMode || bp._draft || p.row._draft || isActive(bp);
    if (!relevant) continue;
    const L = label(RULE, p.row);
    const inCat = activeSoal.filter((s) => matchesKategori(str(s.kategori), p.kategori));
    const pending = pendingSoal.filter((s) => matchesKategori(str(s.kategori), p.kategori)).length;
    const pendingNote = pending ? ` (+${pending} pending review)` : "";
    if (inCat.length < p.jumlah) {
      crossIssue(`${L}: "${p.kategori}" needs ${p.jumlah} questions, only ${inCat.length} active${pendingNote} -> session will be short`, isActive(bp));
      continue;
    }
    for (const b of p.bands) {
      const need = Math.round((b.pct / 100) * p.jumlah);
      const have = inCat.filter((s) => b.test(Number(s.kesulitan))).length;
      if (have < need) {
        warnings.push(`${L}: band ${b.pct}%:${b.cond} needs ${need}, only ${have} active${pendingNote} -> app fills the gap with other difficulties`);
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
      for (const c of ["harga", "kuota", "jangka_waktu_hari"]) {
        if (str(r[c]) !== "" && (!isInt(r[c]) || Number(r[c]) < 0)) errors.push(`${L}: ${c} must be a non-negative integer or empty`);
      }
      if (isActive({ status_aktif: r.featured })) featured++;
    }
    if (featured > 1) errors.push(`${PAKET}: ${featured} packages have featured = 1 (max 1)`);
  }

  const out = {};
  for (const [name, rows] of Object.entries(clean)) {
    out[name] = rows.map(({ _label, _draft, ...rest }) => rest);
  }
  return { errors, warnings, drafts: out };
}
