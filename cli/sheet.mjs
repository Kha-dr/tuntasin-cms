#!/usr/bin/env node
// Sheet CMS CLI. Usage: node cli/sheet.mjs <init|pull|validate|push|coverage> [file]
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { validate, parseKesulitan, matchesKategori, SOAL, BLUEPRINT, RULE } from "./validate.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = resolve(ROOT, ".env");
const SNAPSHOT = resolve(ROOT, ".cache", "snapshot.json");
const PUSH_ORDER = [BLUEPRINT, RULE, SOAL];

function loadEnv() {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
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
  await pull({ quiet: true });
  console.log("\nNext: review the amber rows in the sheet, set status_aktif = 1, then export to D1.");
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
  console.log("\nReady. Read CMS_GUIDE.md for the workflow.");
}

const [cmd, file] = process.argv.slice(2);
const commands = { init: cmdInit, pull: () => pull(), validate: () => cmdValidate(file), push: () => cmdPush(file), coverage: cmdCoverage };
if (!commands[cmd]) fail("Usage: node cli/sheet.mjs <init|pull|validate|push|coverage> [file]");
await commands[cmd]();
