#!/usr/bin/env node
// Sheet CMS CLI. Usage: node cli/sheet.mjs <command> [args]; see CMS_GUIDE.md.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { validate, parseKesulitan, matchesKategori, simulateRetire, checkExportCapacity, SOAL, BLUEPRINT, RULE } from "./validate.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = resolve(ROOT, ".env");
const SNAPSHOT = process.env.CMS_SNAPSHOT_PATH ? resolve(process.env.CMS_SNAPSHOT_PATH) : resolve(ROOT, ".cache", "snapshot.json");
const ANALYTICS_DIR = process.env.CMS_ANALYTICS_DIR ? resolve(process.env.CMS_ANALYTICS_DIR) : resolve(ROOT, ".cache", "analytics");
const PUSH_ORDER = [BLUEPRINT, RULE, SOAL];

function loadEnv() {
  if ((!process.env.SHEET_WEBHOOK_URL || !process.env.SHEET_WEBHOOK_TOKEN) && existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
  const url = process.env.SHEET_WEBHOOK_URL;
  const token = process.env.SHEET_WEBHOOK_TOKEN;
  if (!url || !token) fail("SHEET_WEBHOOK_URL / SHEET_WEBHOOK_TOKEN missing. Run: npm run sheet:init");
  return { url, token };
}

function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

async function readJson(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    fail(`Webhook returned non-JSON (HTTP ${res.status}). Check the deployment is "Anyone" access and the URL ends in /exec.\n${text.slice(0, 200)}`);
  }
}

async function pull({ quiet = false } = {}) {
  const { url, token } = loadEnv();
  const res = await fetch(`${url}?token=${encodeURIComponent(token)}`);
  const data = await readJson(res);
  if (!data.ok) fail(`pull: ${data.error}`);
  mkdirSync(dirname(SNAPSHOT), { recursive: true });
  writeFileSync(SNAPSHOT, JSON.stringify(data, null, 2));
  if (!quiet) {
    for (const [name, s] of Object.entries(data.sheets)) console.log(`  ${name}: ${s.rows.length} rows`);
    console.log(`✓ Saved ${SNAPSHOT}`);
  }
  return data;
}

function loadSnapshot() {
  if (!existsSync(SNAPSHOT)) fail("No snapshot. Run: npm run sheet:pull");
  return JSON.parse(readFileSync(SNAPSHOT, "utf8"));
}

function loadDrafts(file) {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) fail(`File not found: ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    fail(`${file} is not valid JSON: ${e.message}`);
  }
}

function report({ errors, warnings }) {
  warnings.forEach((w) => console.log(`  ⚠ ${w}`));
  errors.forEach((e) => console.log(`  ✗ ${e}`));
  console.log(`\n${errors.length} error(s), ${warnings.length} warning(s)`);
  return errors.length === 0;
}

async function cmdValidate(file) {
  const snapshot = loadSnapshot();
  console.log(`Snapshot from ${snapshot.pulledAt}${file ? `, drafts from ${file}` : " (auditing existing rows)"}\n`);
  const ok = report(validate(snapshot, file ? loadDrafts(file) : null));
  process.exit(ok ? 0 : 1);
}

async function cmdPush(file) {
  if (!file) fail("Usage: npm run sheet:push <drafts.json>");
  // Validation runs on the merged result, so an invalid edit blocks the whole file.
  const drafts = loadDrafts(file);
  console.log("Pulling fresh snapshot...");
  const snapshot = await pull({ quiet: true });
  const result = validate(snapshot, drafts);
  if (!report(result)) fail("Validation failed. Nothing was pushed.");

  const { url, token } = loadEnv();
  const pushedIds = [];
  for (const sheet of PUSH_ORDER) {
    const rows = result.drafts[sheet];
    if (!rows?.length) continue;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token, sheet, rows }),
    });
    const data = await readJson(res);
    if (!data.ok) fail(`push ${sheet}: ${data.error} (sheets before it in [${PUSH_ORDER.join(", ")}] were already appended)`);
    if (sheet === SOAL) pushedIds.push(...(data.ids || []));
    const ids = data.ids?.length ? `, ids ${data.ids[0]}-${data.ids[data.ids.length - 1]}` : "";
    console.log(`✓ ${sheet}: appended ${data.appended} row(s) from row ${data.firstRow}${ids} with status_aktif = 0`);
  }

  for (const sheet of PUSH_ORDER) {
    const updates = result.updates[sheet];
    if (!updates?.length) continue;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token, action: "update", sheet, updates }),
    });
    const data = await readJson(res);
    if (!data.ok) fail(`update ${sheet}: ${data.error} (new rows above were already appended; no edits were applied to ${sheet})`);
    const review = data.backToReview ? ", set back to status_aktif = 0 for review" : "";
    console.log(`✓ ${sheet}: edited ${data.updated} row(s), ${data.cells} cell(s)${review}. Logged in log_perubahan.`);
  }
  // Read back what landed so a silent webhook problem can't pass as success.
  const after = await pull({ quiet: true });
  const byId = new Map(after.sheets[SOAL].rows.map((r) => [String(r.id), r]));
  const missing = pushedIds.filter((id) => String(byId.get(String(id))?.status_aktif ?? "") !== "0");
  if (missing.length) fail(`Question id ${missing.join(", ")} not found in the sheet after push (or not waiting for review). Check the sheet before pushing again.`);
  if (pushedIds.length) console.log(`✓ Verified: ${pushedIds.length} new question(s) are in the sheet, waiting for review`);
  console.log("\nNext: show the user the questions, then npm run sheet:approve -- <ids> and npm run sheet:export -- t_bank_soal.");
}

// What each exam needs per difficulty band versus what the bank has, so an AI
// knows exactly which questions to write.
function cmdCoverage() {
  const { sheets } = loadSnapshot();
  const s = (v) => String(v ?? "").trim();
  const soal = sheets[SOAL].rows.filter((r) => s(r.id));
  const active = soal.filter((r) => s(r.status_aktif) === "1");
  const pending = soal.filter((r) => s(r.status_aktif) !== "1");
  const blueprints = sheets[BLUEPRINT].rows.filter((r) => s(r.id_jenis));
  blueprints.sort((a, b) => s(b.status_aktif).localeCompare(s(a.status_aktif)));

  let totalGap = 0;
  for (const bp of blueprints) {
    const rules = sheets[RULE].rows.filter((r) => s(r.id_jenis) === s(bp.id_jenis));
    const state = s(bp.status_aktif) === "1" ? "ACTIVE" : "inactive";
    console.log(`\n${bp.id_jenis}  (${state}, ${rules.length} rule${rules.length === 1 ? "" : "s"})`);
    if (!rules.length) console.log("  no rules yet");
    for (const rule of rules) {
      const kat = s(rule.kategori);
      const jumlah = Number(rule.jumlah) || 0;
      const inCat = (rows) => rows.filter((q) => matchesKategori(s(q.kategori), kat));
      const a = inCat(active);
      const p = inCat(pending);
      const { bands, error } = parseKesulitan(rule.kesulitan);
      console.log(`  ${kat}  needs ${jumlah}, has ${a.length} active${p.length ? ` + ${p.length} pending` : ""}`);
      if (error) { console.log(`    kesulitan invalid: ${error}`); continue; }
      for (const b of bands) {
        const need = Math.round((b.pct / 100) * jumlah);
        const have = a.filter((q) => b.test(Number(q.kesulitan))).length;
        const waiting = p.filter((q) => b.test(Number(q.kesulitan))).length;
        const gap = Math.max(0, need - have);
        totalGap += gap;
        const mark = gap ? `WRITE ${gap}` : "ok";
        console.log(`    ${`${b.pct}% kesulitan ${b.cond}`.padEnd(24)} need ${String(need).padStart(3)}  active ${String(have).padStart(3)}${waiting ? `  pending ${waiting}` : ""}  ${mark}`);
      }
    }
  }
  console.log(`\nTotal questions still to write: ${totalGap}`);
  console.log("Gaps count active questions only. Pending ones count once a human sets status_aktif = 1.");
}

// Start-of-session overview for agents: setup state, what is waiting, what is missing.
async function cmdStatus() {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  if (!process.env.SHEET_WEBHOOK_URL || !process.env.SHEET_WEBHOOK_TOKEN) {
    console.log("SETUP: not connected. Ask the sheet owner for the link and access code, then run: npm run sheet:init");
    return;
  }
  const { sheets, pulledAt } = await pull({ quiet: true });
  const s = (v) => String(v ?? "").trim();
  const soal = sheets[SOAL].rows.filter((r) => s(r.id));
  const pending = soal.filter((r) => s(r.status_aktif) !== "1");
  const exams = sheets[BLUEPRINT].rows.filter((r) => s(r.id_jenis));
  const activeExams = exams.filter((r) => s(r.status_aktif) === "1");
  console.log(`SETUP: connected (snapshot ${pulledAt})`);
  console.log(`QUESTIONS: ${soal.length} total, ${soal.length - pending.length} active, ${pending.length} waiting for review or retired`);
  console.log(`EXAMS: ${exams.length} total, ${activeExams.length} active (${activeExams.map((r) => s(r.id_jenis)).join(", ") || "none"})`);
  const { errors, warnings } = validate({ sheets, pulledAt }, null);
  console.log(`PROBLEMS: ${errors.length} error(s), ${warnings.length} warning(s)`);
  // Same message on many rows → one line with the row list.
  const groups = new Map();
  for (const [mark, msg] of [...errors.map((e) => ["✗", e]), ...warnings.map((w) => ["⚠", w])]) {
    const m = msg.match(/^(\S+) row (\d+): (.*)$/);
    const key = m ? `${mark} ${m[1]}: ${m[3]}` : `${mark} ${msg}`;
    if (!groups.has(key)) groups.set(key, []);
    if (m) groups.get(key).push(m[2]);
  }
  for (const [key, rows] of groups) console.log(`  ${key}${rows.length ? ` (row ${rows.join(", ")})` : ""}`);
  console.log("\nCOVERAGE");
  cmdCoverage();

  // What is left to do: waiting questions, and anything not yet in the app.
  console.log("\nTO DO");
  const waiting = pending.map((r) => s(r.id));
  console.log(`  Waiting for approval: ${waiting.length ? waiting.join(", ") : "none"} (retired questions are also status 0; check before approving)`);
  try {
    const { url, token } = loadEnv();
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ token, action: "doctor" }) });
    const d = JSON.parse(await res.text());
    if (!d.ok) throw new Error(d.error);
    console.log(`  Database connection: ${d.worker.status}`);
    if (d.tables) printTables(d.tables);
  } catch (e) {
    console.log(`  Could not compare with the app: ${e.message}. Run npm run sheet:doctor.`);
  }
}

async function cmdInit() {
  const args = Object.fromEntries(
    process.argv.slice(3).map((a) => a.match(/^--?([^=]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]),
  );
  let url = args.url ?? process.env.SHEET_WEBHOOK_URL;
  let token = args.token ?? process.env.SHEET_WEBHOOK_TOKEN;
  if (!url || !token) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    url ||= (await rl.question("SHEET_WEBHOOK_URL (…/exec): ")).trim();
    token ||= (await rl.question("SHEET_WEBHOOK_TOKEN: ")).trim();
    rl.close();
  }
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)) {
    fail("URL must look like https://script.google.com/macros/s/<id>/exec");
  }
  writeFileSync(ENV_FILE, `SHEET_WEBHOOK_URL=${url}\nSHEET_WEBHOOK_TOKEN=${token}\n`);
  process.env.SHEET_WEBHOOK_URL = url;
  process.env.SHEET_WEBHOOK_TOKEN = token;

  const gi = resolve(ROOT, ".gitignore");
  const ignored = existsSync(gi) ? readFileSync(gi, "utf8").split(/\r?\n/) : [];
  const missing = [".env", ".cache/"].filter((l) => !ignored.includes(l));
  if (missing.length) appendFileSync(gi, missing.join("\n") + "\n");

  console.log("✓ Wrote .env\nTesting connection...");
  await pull();
  console.log("\nReady. Next: npm run sheet:status (see AGENTS.md).");
}

async function post(body) {
  const { url, token } = loadEnv();
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ token, ...body }),
  });
  const data = await readJson(res);
  if (!data.ok) fail(`${body.action}: ${data.error}`);
  return data;
}

const ARGS = process.argv.slice(3);
const ids = () => {
  const list = ARGS.filter((a) => !a.startsWith("--")).flatMap((a) => a.split(",")).map((a) => a.trim()).filter(Boolean);
  if (!list.length) fail("Give one or more ids, e.g. 101 102 103");
  return list;
};
const TABLE_ARGS = () => ARGS.filter((a) => a.startsWith("t_"));

// Activate questions, but only ones that pass every validator check.
async function cmdApprove() {
  const wanted = ids();
  const snapshot = await pull({ quiet: true });
  const rows = new Map(snapshot.sheets[SOAL].rows.map((r) => [String(r.id).trim(), r]));
  const { errors } = validate(snapshot, null);
  const bad = [];
  for (const id of wanted) {
    const r = rows.get(id);
    if (!r) { bad.push(`id ${id}: no such question`); continue; }
    errors.filter((e) => e.startsWith(`${SOAL} row ${r._row}:`)).forEach((e) => bad.push(`id ${id}: ${e.split(": ").slice(1).join(": ")}`));
  }
  if (bad.length) { bad.forEach((b) => console.log(`  ✗ ${b}`)); fail("Nothing was approved. Fix these first."); }
  const data = await post({ action: "approve", ids: wanted });
  const skipped = wanted.filter((id) => !data.approved.includes(id));
  console.log(`✓ Approved ${data.approved.length} question(s)${data.approved.length ? `: ${data.approved.join(", ")}` : ""}`);
  if (skipped.length) console.log(`  (already active: ${skipped.join(", ")})`);
  console.log("Next: npm run sheet:export -- t_bank_soal  (shows what changes, then add --yes to send)");
}

async function cmdRetire() {
  const wanted = ids();
  console.log("Pulling fresh snapshot...");
  const snapshot = await pull({ quiet: true });
  const { unknownIds, issues } = simulateRetire(snapshot, wanted);
  if (unknownIds.length) {
    fail(`t_bank_soal: id ${unknownIds.join(", ")} tidak ditemukan di sheet. Tidak ada yang diubah.`);
  }
  if (issues.length) {
    issues.forEach((issue) => console.log(`  ✗ ${issue.message}`));
    fail("Penonaktifan dibatalkan: blueprint aktif akan kekurangan soal atau melanggar aturan fixed_questions 1:1. Tidak ada yang diubah.");
  }
  const data = await post({ action: "retire", ids: wanted });
  console.log(`✓ Retired (status_aktif = 0, row hidden): ${data.retired.join(", ") || "none changed"}`);
  console.log("Next: npm run sheet:export -- t_bank_soal --yes, so the app stops using them.");
}

async function cmdActivateExam() {
  const data = await post({ action: "activateExam", ids: ids() });
  console.log(`✓ Activated exam(s): ${data.activated.join(", ") || "none changed"}`);
  console.log("Next: npm run sheet:export -- t_blueprint_ujian --yes");
}

async function cmdActivateRule() {
  const [table, ...rest] = ARGS.filter((a) => !a.startsWith("--"));
  if (table !== "t_archetype_rules" && table !== "t_insight_rules") {
    fail("Give table (t_archetype_rules or t_insight_rules) followed by rule id(s)");
  }
  const wanted = rest.flatMap((a) => a.split(",")).map((a) => a.trim()).filter(Boolean);
  if (!wanted.length) fail("Give one or more rule ids");
  const data = await post({ action: "activateRule", sheet: table, ids: wanted });
  console.log(`✓ Activated rule(s) in ${table}: ${data.activated.join(", ") || "none changed"}`);
  console.log(`Next: npm run sheet:export -- ${table} --yes`);
}

async function cmdReplaceSections() {
  const [idJenis, draftFile] = ARGS.filter((a) => !a.startsWith("--"));
  if (!idJenis || !draftFile) fail("Usage: npm run sheet:replace-sections -- <id_jenis> <drafts/file.json>");
  const drafts = JSON.parse(readFileSync(draftFile, "utf8"));
  const list = (drafts[RULE] || []).filter((r) => String(r.id_jenis).trim() === idJenis);
  if (!list.length) fail(`No ${RULE} rows for "${idJenis}" found in ${draftFile}`);
  const data = await post({ action: "replaceSections", id_jenis: idJenis, sections: list });
  console.log(`✓ ${data.result.id_jenis}: replaced ${data.result.deleted} old section(s) with ${data.result.added} new section(s)`);
}

// ---- Bagian Soal Paket, one paket at a time (read-only list + removing chosen rows).
// Both only add commands: edits still go through sheet:push (key id_jenis + kategori,
// plus kesulitan or _row when a paket has several sections with the same kategori).
function paketSections(snapshot, idJenis) {
  const rows = snapshot.sheets?.[RULE]?.rows || [];
  return rows.filter((r) => String(r.id_jenis).trim() === idJenis);
}

async function cmdSections() {
  const [idJenis] = ARGS.filter((a) => !a.startsWith("--"));
  if (!idJenis) fail("Usage: npm run sheet:sections -- <id_jenis>");
  const snapshot = await pull({ quiet: true });
  const list = paketSections(snapshot, idJenis);
  if (!list.length) fail(`"${idJenis}" has no sections in ${RULE}.`);
  const active = (snapshot.sheets?.[SOAL]?.rows || []).filter((q) => String(q.status_aktif).trim() === "1");
  let total = 0;
  console.log(`${idJenis}: ${list.length} section(s)`);
  for (const r of list) {
    const k = parseKesulitan(r.kesulitan);
    const fit = active.filter((q) => matchesKategori(String(q.kategori).trim(), String(r.kategori).trim())
      && (!k.bands || k.bands.some((b) => b.test(Number(q.kesulitan))))).length;
    total += Number(r.jumlah) || 0;
    console.log(`  _row ${r._row} · ${r.kategori} · jumlah ${r.jumlah} · kesulitan ${r.kesulitan} · ${r.skoring} · budget ${r.budget_detik}s · ${fit} active match`);
  }
  console.log(`Total: ${total} questions.`);
  console.log(`Edit one: sheet:push with updates key { id_jenis, kategori, _row } (or kesulitan instead of _row).`);
  console.log(`Remove some: npm run sheet:remove-sections -- ${idJenis} <_row,_row>`);
}

async function cmdRemoveSections() {
  const [idJenis, rowsArg] = ARGS.filter((a) => !a.startsWith("--"));
  if (!idJenis || !rowsArg) fail("Usage: npm run sheet:remove-sections -- <id_jenis> <_row,_row>");
  const drop = new Set(rowsArg.split(",").map((s) => Number(s.trim())).filter(Boolean));
  const snapshot = await pull({ quiet: true });
  const list = paketSections(snapshot, idJenis);
  const unknown = [...drop].filter((n) => !list.some((r) => Number(r._row) === n));
  if (unknown.length) fail(`_row ${unknown.join(", ")} is not a section of "${idJenis}". Run npm run sheet:sections -- ${idJenis}`);
  const keep = list.filter((r) => !drop.has(Number(r._row))).map(({ _row, ...r }) => r);
  if (!keep.length) fail(`That would leave "${idJenis}" with no sections. Deactivate the paket instead.`);
  // Same server action as replace-sections: the stock guard and Log Perubahan apply.
  const data = await post({ action: "replaceSections", id_jenis: idJenis, sections: keep });
  console.log(`✓ ${data.result.id_jenis}: removed ${drop.size} section(s), ${data.result.added} left`);
}

function printTables(tables) {
  for (const t of tables) {
    if (t.error) { console.log(`  ✗ ${t.table}: ${t.error}`); continue; }
    const d = t.diff || {};
    const counts = `${d.added ?? 0} new, ${d.changed ?? 0} changed, ${d.unchanged ?? 0} unchanged${d.onlyInD1 ? `, ${d.onlyInD1} only in the app` : ""}`;
    if (t.blocked) console.log(`  ✗ ${t.table}: ${counts}. Cannot send: ${t.blocked}`);
    else if ("sent" in t) console.log(`  ✓ ${t.table}: sent ${t.sent} rows (${counts})`);
    else console.log(`  ${d.added || d.changed ? "•" : "✓"} ${t.table}: ${d.added || d.changed ? counts : "app already matches the sheet"}`);
    if (t.warning) console.log(t.warning.split("\n").map((l) => `      ⚠ ${l}`).join("\n"));
    for (const r of (d.changes || []).slice(0, 3)) {
      for (const c of r.cols) console.log(`      ${d.key} ${r.key} · ${c.col}: sheet ${JSON.stringify(c.sheet)} vs app ${c.missingInApp ? "(column missing in the app)" : JSON.stringify(c.app)}`);
    }
  }
}

// Preview by default; --yes sends, then re-checks that the app matches.
async function cmdExport() {
  const tables = TABLE_ARGS();
  // Bank Soal and Paket Tryout check each other (enough active questions per paket): always sent together, Bank Soal first.
  if (tables.includes(SOAL) || tables.includes(BLUEPRINT)) {
    const rest = tables.filter((t) => t !== SOAL && t !== BLUEPRINT);
    tables.splice(0, tables.length, SOAL, BLUEPRINT, ...rest);
  }
  // --ids=54,60: send only these Bank Soal questions (others stay as they are in the app).
  const idsArg = ARGS.find((a) => a.startsWith("--ids="));
  const ids = idsArg ? idsArg.slice(6).split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  if (ids && tables.some((t) => t !== SOAL && t !== BLUEPRINT)) fail("--ids only works with t_bank_soal (Paket Tryout is added automatically).");
  const touchesContent = !tables.length || tables.includes(SOAL) || tables.includes(BLUEPRINT);
  if (touchesContent) {
    console.log("Pulling fresh snapshot...");
    const snapshot = await pull({ quiet: true });
    const { errors } = checkExportCapacity(snapshot, { tables, ids });
    if (errors.length) {
      errors.forEach((e) => console.log(`  ✗ ${e}`));
      fail("Export dibatalkan: kondisi sheet akan membuat blueprint aktif kekurangan soal atau melanggar aturan fixed_questions 1:1.");
    }
  }
  const preview = await post({ action: "preview", tables, ids });
  console.log("Sheet vs app:");
  printTables(preview.tables);
  const blockedTables = preview.tables.filter((t) => t.blocked);
  if (blockedTables.length) {
    const blockingRequested = ARGS.includes("--yes") || blockedTables.some((t) => (!tables.length ? (t.table === SOAL || t.table === BLUEPRINT) : tables.includes(t.table)));
    if (blockingRequested) {
      fail("Export dibatalkan karena ada tabel yang diblokir (lihat detail di atas).");
    }
  }
  if (!ARGS.includes("--yes")) {
    console.log("\nNothing sent. Run again with --yes to send.");
    return;
  }
  const sendable = preview.tables.filter((t) => !t.blocked && !t.error && (t.diff.added || t.diff.changed)).map((t) => t.table);
  if (!sendable.length) { console.log("\nNothing to send."); return; }
  console.log(`\nSending ${sendable.join(", ")}…`);
  const sent = await post({ action: "export", tables: sendable, ids });
  printTables(sent.tables);
  if (sent.tables.some((t) => t.error || t.blocked)) {
    fail("Export gagal dikirim (lihat detail di atas).");
  }
  const after = await post({ action: "preview", tables: sendable, ids });
  const off = after.tables.filter((t) => t.diff && (t.diff.added || t.diff.changed));
  if (off.length) {
    for (const t of off) {
      console.log(`  ✗ ${t.table} still differs: ${t.diff.added || 0} not in the app, ${t.diff.changed || 0} changed.`);
      for (const r of t.diff.changes || []) {
        for (const c of r.cols) console.log(`      ${t.diff.key} ${r.key} · ${c.col}: sheet ${JSON.stringify(c.sheet)} vs app ${c.missingInApp ? "(column missing in the app)" : JSON.stringify(c.app)}`);
      }
    }
    fail(`After export the app still differs (details above). Fix those cells or columns, or run npm run sheet:doctor.`);
  }
  console.log("✓ Verified: the app now matches the sheet. Questions show immediately; exam changes within 1 hour.");
}

// Removes sections whose paket no longer exists. No ids = every orphan in the snapshot.
// Tick (or with --undo clear) `hapus` on questions or pakets. Used ones are refused.
// Nothing leaves the app until a person presses Kirim ke aplikasi in the sheet.
async function cmdMarkDelete() {
  const [table, idsArg] = ARGS.filter((a) => !a.startsWith("--"));
  if (![SOAL, BLUEPRINT].includes(table) || !idsArg) fail(`Usage: npm run sheet:mark-delete -- <${SOAL}|${BLUEPRINT}> <id,id> [--undo]`);
  const undo = ARGS.includes("--undo");
  const data = await post({ action: "markDelete", sheet: table, ids: idsArg.split(",").map((s) => s.trim()).filter(Boolean), undo });
  for (const r of data.result) console.log(r.ok ? `  ✓ ${r.id}: ${undo ? "hapus cleared" : "marked hapus"}` : `  ✗ ${r.id}: ${r.error}`);
  if (!undo) console.log("Deleted from the app and the sheet only when the user presses Kirim ke aplikasi in the sheet.");
}

async function cmdDeleteOrphans() {
  const given = ARGS.filter((a) => !a.startsWith("--")).flatMap((a) => a.split(",")).map((a) => a.trim()).filter(Boolean);
  const snap = await pull({ quiet: true });
  const paket = new Set(snap.sheets[BLUEPRINT].rows.map((r) => String(r.id_jenis).trim()));
  const orphans = [...new Set(snap.sheets[RULE].rows.map((r) => String(r.id_jenis).trim()).filter((id) => id && !paket.has(id)))];
  const ids = given.length ? given : orphans;
  const notOrphan = ids.filter((id) => !orphans.includes(id));
  if (notOrphan.length) fail(`Not orphans (their paket exists): ${notOrphan.join(", ")}`);
  if (!ids.length) { console.log("No orphan sections."); return; }
  const data = await post({ action: "deleteOrphans", ids });
  data.deleted.forEach((d) => console.log(`✓ ${d.id}: ${d.sections} section(s) deleted`));
}

async function cmdDoctor() {
  const d = await post({ action: "doctor" });
  const w = d.worker;
  console.log(`WORKER: ${w.status}${w.url ? ` (${w.url})` : ""}`);
  if (w.status === "not configured") console.log("  → Owner: add WORKER_URL, ACCESS_CLIENT_ID, ACCESS_CLIENT_SECRET in Apps Script → Project Settings → Script Properties (README: Connect the database).");
  if (w.status === "access rejected") console.log(`  → ${w.help || "Owner: check the service token in Script Properties and the Access policy."}`);
  if (d.health?.error) console.log(`HEALTH: check failed: ${d.health.error}`);
  else {
    console.log(`HEALTH: ${d.health.issues.length} problem(s), ${d.health.pending} question(s) with status_aktif = 0`);
    d.health.issues.forEach((i) => console.log(`  ✗ ${i}`));
  }
  if (d.tables) { console.log("SHEET VS APP:"); printTables(d.tables); }
  console.log(`OPEN POP-UP + PANEL: ${d.openPopup ? "installed" : "not installed (TuntasIn → Pengaturan → Setup / format sheet)"}`);
}

function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function parseAnalyticsArgs(args) {
  let days = 30;
  let since;
  let until;
  let datasets;
  let limit;
  let includeAnswers = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--include-answers") {
      includeAnswers = true;
      continue;
    }
    const eq = a.indexOf("=");
    const flag = eq !== -1 ? a.slice(0, eq) : a;
    const takeVal = () => {
      if (eq !== -1) return a.slice(eq + 1);
      if (i + 1 >= args.length) fail(`Missing value for ${flag}`);
      return args[++i];
    };

    if (flag === "--days") {
      const n = Number(takeVal());
      if (!Number.isInteger(n) || n < 1) fail("--days must be a positive integer");
      days = n;
    } else if (flag === "--since") {
      const v = takeVal().trim();
      if (!isIsoDate(v)) fail("--since must be YYYY-MM-DD");
      since = v;
    } else if (flag === "--until") {
      const v = takeVal().trim();
      if (!isIsoDate(v)) fail("--until must be YYYY-MM-DD");
      until = v;
    } else if (flag === "--datasets") {
      const list = takeVal().split(",").map((s) => s.trim()).filter(Boolean);
      if (!list.length) fail("--datasets must be a comma-separated list");
      datasets = list;
    } else if (flag === "--limit") {
      const n = Number(takeVal());
      if (!Number.isInteger(n) || n < 1) fail("--limit must be a positive integer");
      limit = n;
    } else {
      fail(`Unknown flag: ${a}`);
    }
  }

  if (!since) {
    since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  }
  const payload = { since, includeAnswers };
  if (until) payload.until = until;
  if (datasets) payload.datasets = datasets;
  if (limit !== undefined) payload.limit = limit;
  return payload;
}

async function cmdAnalytics() {
  const payload = parseAnalyticsArgs(ARGS);
  const data = await post({ action: "analytics", ...payload });
  const bundle = {
    exportedAt: data.exportedAt,
    params: data.params,
    counts: data.counts,
    datasets: data.datasets || {},
  };
  mkdirSync(ANALYTICS_DIR, { recursive: true });
  const latestPath = resolve(ANALYTICS_DIR, "latest.json");
  writeFileSync(latestPath, JSON.stringify(bundle, null, 2));
  for (const [name, rows] of Object.entries(bundle.datasets)) {
    writeFileSync(resolve(ANALYTICS_DIR, `${name}.json`), JSON.stringify(rows, null, 2));
  }
  const range = bundle.params?.until ? `${bundle.params.since}..${bundle.params.until}` : `since ${bundle.params?.since || payload.since}`;
  console.log(`✓ Analytics exported (${range}):`);
  for (const [name, rows] of Object.entries(bundle.datasets)) {
    console.log(`  ${name}: ${rows.length} row(s) -> ${resolve(ANALYTICS_DIR, `${name}.json`)}`);
  }
  console.log(`✓ Saved ${latestPath}`);
}

const [cmd, file] = process.argv.slice(2);
const commands = {
  init: cmdInit, status: cmdStatus, pull: () => pull(), validate: () => cmdValidate(file), push: () => cmdPush(file), coverage: cmdCoverage,
  approve: cmdApprove, retire: cmdRetire, "activate-exam": cmdActivateExam, "activate-rule": cmdActivateRule, "replace-sections": cmdReplaceSections, export: cmdExport, doctor: cmdDoctor,
  "delete-orphans": cmdDeleteOrphans, sections: cmdSections, "remove-sections": cmdRemoveSections, "mark-delete": cmdMarkDelete,
  analytics: cmdAnalytics,
};
if (!commands[cmd]) fail(`Usage: node cli/sheet.mjs <${Object.keys(commands).join("|")}> [args]`);
await commands[cmd]();
