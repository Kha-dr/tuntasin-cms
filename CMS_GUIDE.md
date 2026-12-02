# Sheet CMS Guide

Content for the TuntasIn tryout app lives in a Google Sheet and is exported to Cloudflare D1 from the sheet's sidebar. This repo has a small CLI that lets a person or an AI agent add rows to that sheet through an Apps Script web app, behind a deterministic validator.

**Agents: what you may and may not do**

- You may **append** and **edit** rows in `t_bank_soal`, `t_blueprint_ujian`, `rule_komposisi__t_blueprint_ujian`, `t_archetype_rules`, `t_insight_rules`, and (with scoped single-target edits and explicit user confirmation) `t_paket_ujian`, `t_promo`, `t_referral_config`, `t_blogs`, and `t_sla` through `npm run sheet:push`.
- New/edited rows land with `status_aktif = 0` unless `allowStatus: true` is used under explicit user instruction for specific rows. Never do global/bulk edits on pricing, promos, SLA, blogs, or `status_aktif`.
- Uncurated (`status_aktif = 0`) questions in `t_bank_soal` are excluded from `Paket Tryout` active counts/preview until approved (`sheet:approve`).
- After the user has seen the changes and said yes, you may **approve** questions (`sheet:approve`), **activate an exam** (`sheet:activate-exam`), **activate rules** (`sheet:activate-rule`), **replace exam sections** (`sheet:replace-sections`), **retire** questions (`sheet:retire`), and **send** allowed tables to the app (`sheet:export --yes`).
- **Google Sheets MCP fallback:** Sheet URL `https://docs.google.com/spreadsheets/d/1-TMlJSqJuFnrQ5hhNagQCW9mzRxyr8j9HSN9pkzrjuU/edit`. Only use direct Sheets MCP when CLI/webhook is blocked, ask user first, never overwrite `t_blueprint_ujian!D2` (`rule_komposisi`) or `json_builder`, and run `sheet:validate` + `sheet:export` afterwards.
- Every change is recorded in the `log_perubahan` tab.
- You cannot delete rows, change `id`, `rule_komposisi` or key columns, export any other tab (prices, promos, blogs…), or remove rows from the app. The webhook refuses all of these.
- Never print or commit `.env`.

## Setup

```sh
npm run sheet:init                       # prompts for the two values
npm run sheet:init -- --url=https://script.google.com/macros/s/<id>/exec --token=<token>
```

This writes `.env` (gitignored) and runs a test pull. Requires Node 20.12+. No `npm install` needed: there are no dependencies.

## Workflow

0. `npm run sheet:status`: setup check, fresh pull, problems, coverage, and a TO DO list (questions waiting for approval, sheet vs app). Run it at the start of every session.
1. `npm run sheet:pull`: saves the current sheet to `.cache/snapshot.json`. Read it to learn existing categories, difficulty spread and wording style before drafting.
2. Write new rows to a drafts file, e.g. `drafts/2026-11-28-skb-kka.json` (format below).
3. `npm run sheet:validate drafts/<file>.json`: fix every `✗` error. Warnings (`⚠`) are informational.
4. `npm run sheet:push drafts/<file>.json`: re-pulls, re-validates, aborts on any error, appends, then reads the sheet back to verify every new id landed.
5. `npm run sheet:approve -- 141 142 143`: sets `status_aktif = 1`. Refuses any id that fails validation.
6. `npm run sheet:export -- t_bank_soal`: shows new/changed counts versus the app. Add `--yes` to send; it then re-checks that the app matches. Exam changes need `t_blueprint_ujian` (this also carries the rules).

Other commands:

- `npm run sheet:activate-exam -- SKD_TWK`: sets an exam's `status_aktif = 1`. Refused (nothing changes) when the exam has no sections or any section has fewer active questions than `jumlah`.
- `npm run sheet:activate-rule -- t_archetype_rules arch_new`: sets `status_aktif = 1` on rules in `t_archetype_rules` or `t_insight_rules`. Export that table afterwards.
- `npm run sheet:retire -- 115 119`: sets `status_aktif = 0` and hides the row. Export `t_bank_soal` afterwards.
- `hapus` (Bank Soal, Paket Tryout): sheet-only checkbox. The AI ticks or clears it only with `npm run sheet:mark-delete -- <table> <id,id> [--undo]` after the user said yes (refuses ids used in tryout history); never with `sheet:push`. Ticked rows are excluded from the snapshot rules, validation and export; Kirim ke aplikasi deletes them (app first, then sheet) unless tryout history uses them.
- `npm run sheet:sections -- <id_jenis>`: lists a paket's sections with their `_row`, jumlah, kesulitan, skoring, budget and how many active questions match kategori and kesulitan. Read-only.
- `npm run sheet:remove-sections -- <id_jenis> <_row,_row>`: removes the chosen sections of a paket (keeps the rest; same guard and log as `sheet:replace-sections`). Refuses to leave a paket with no sections.
- Editing one section: `sheet:push` with `updates` keyed by `{ id_jenis, kategori, _row }` (from `sheet:sections`), or `{ id_jenis, kategori, kesulitan }`. Needed when a paket has several sections with the same kategori.
- `npm run sheet:delete-orphans [-- SKD_CPNS]`: deletes sections whose paket no longer exists (all orphans when no id is given). Refuses an id whose paket exists.
- `npm run sheet:doctor`: database connection, health issues, sheet vs app. Use it first when anything fails.

Export of `t_blueprint_ujian` is refused when it would delete exams from the app (rows only in the app, or rows hidden by a filter). A human must do that from the sheet.

`npm run sheet:validate` with no file audits the whole snapshot (existing rows, prices, capacity).

`npm run sheet:coverage` prints, for every exam and difficulty band, how many questions it needs versus how many are active and pending, and a `WRITE n` marker where questions are missing. Run it before writing questions and target those gaps.

The validator also warns when one answer letter dominates (more than 40% of a category, or more than half of a batch of new questions). Spread the correct letter across A to E.

## Drafts file format

One JSON object; each key is a sheet name holding an array of new rows. Include only the sheets you are adding to. Push order is blueprint → rules → questions, so a new blueprint and its rules can go in one file.

```json
{
  "t_blueprint_ujian": [
    { "id_jenis": "SKD_TWK", "nama_ujian": "SKD TWK", "durasi_detik": 3000 }
  ],
  "rule_komposisi__t_blueprint_ujian": [
    { "id_jenis": "SKD_TWK", "kategori": "SKD/TWK", "jumlah": 30,
      "kesulitan": "70%:<8,30%:8-10", "skoring": "MUTLAK:5:0" }
  ],
  "t_bank_soal": [
    { "kategori": "SKD/TWK/Pancasila", "kesulitan": 4,
      "soal": "…", "opsi_a": "…", "opsi_b": "…", "opsi_c": "…", "opsi_d": "…", "opsi_e": "…",
      "kunci_jawaban": "A", "penjelasan_jawaban": "…",
      "alasan_a": "-", "alasan_b": "…", "alasan_c": "…", "alasan_d": "…", "alasan_e": "…" }
  ]
}
```

Do not send `id`, `status_aktif` or `rule_komposisi`: the sheet sets them. They are dropped with a warning if present.

### Editing existing rows

Add an `updates` object to the same file. Each entry names the row by its key columns and lists only the columns to change:

```json
{
  "updates": {
    "t_bank_soal": [
      { "id": 12, "set": { "opsi_b": "Teks opsi yang sudah diperbaiki", "kesulitan": 6 } }
    ],
    "t_blueprint_ujian": [
      { "id_jenis": "SKB BATCH I", "set": { "durasi_detik": 5400 } }
    ],
    "rule_komposisi__t_blueprint_ujian": [
      { "id_jenis": "SKB BATCH I", "kategori": "SKB/Kemampuan Khusus/Risiko Fraud", "set": { "jumlah": 8 } }
    ]
  }
}
```

| Sheet | Key columns |
|---|---|
| `t_bank_soal` | `id` |
| `t_blueprint_ujian` | `id_jenis` |
| `rule_komposisi__t_blueprint_ujian` | `id_jenis` + `kategori` |

- The validator applies your changes to the current snapshot and checks the **resulting** row with every rule a new row gets (including duplicates). One invalid edit blocks the whole file.
- The webhook finds every row before writing; if any key matches no row or several rows, nothing is changed.
- Edited questions and exams go back to `status_aktif = 0`. Tell the human which ids to re-check.
- Ids are never reused: new questions always get a number above any id ever handed out, even if rows were deleted.

## Sheets

Tabs are shown under friendly names (`gscript/tabs.js`: Bank Soal = `t_bank_soal`, Paket Tryout = `t_blueprint_ujian`, Bagian Soal Paket = `rule_komposisi__t_blueprint_ujian`, Harga Paket = `t_paket_ujian`, …). Drafts files and the webhook keep using the table names below.

### `t_bank_soal` (question bank)

`id, status_aktif, kategori, kesulitan, soal, opsi_a..opsi_e, kunci_jawaban, penjelasan_jawaban, alasan_a..alasan_e`

- `kategori` is a `/` path, e.g. `SKB/Kemampuan Khusus/Risiko Fraud`. A rule with kategori `SKB/Kemampuan Khusus` picks questions whose kategori equals it **or** starts with `SKB/Kemampuan Khusus/`.
- `kesulitan`: integer 1–10.
- `opsi_a..e`: option text only, no `A.` / `a)` prefix (the validator strips these).
- `kunci_jawaban`:
  - MUTLAK category: one letter `A`–`E`.
  - GRADASI category: all 5 letters ordered from highest to lowest score, e.g. `B,A,E,C,D` (B gets 5 points, A 4, …).
- `alasan_x`: why option x is right or wrong. The existing convention is `-` for the correct option.
- All text fields are required. Duplicate `soal` text (case and punctuation ignored) is an error.
- A new question whose `kategori` no paket uses yet is a warning (it reaches users once a paket section uses it). It is an error only when it differs from a used kategori by case or spaces (a typo); the validator suggests the right spelling. Two options with the same text is an error.
- After pushing, `sheet:push` reads the sheet back and fails if any new question id is missing.

#### Markdown, KaTeX, and SVG rules (`soal`, `opsi_a..e`, `penjelasan_jawaban`, `alasan_a..e`)

- **Double-escape backslashes in JSON:** Always write `\\times`, `\\right)`, `\\dfrac`, `\\frac`, `\\beta`, `\\cancel`, `\\mathbf`. Unescaped `\t`, `\r`, `\f`, `\b` turn into control characters and break LaTeX.
- **Inline math (`$...$`):** Must stay on **one single line** (no literal newlines inside `$...$`). For multi-line or centered equations, use `$$` on its own lines (`$$\n...\n$$`).
- **KaTeX-only commands:** Use KaTeX-supported commands (`\dfrac`, `\frac`, `\sqrt`, `\times`, `\div`, `\left(`, `\right)`, `\text{}`, `\mathbf{}`, `\cancel{}`, `\color{}`). Do not use TikZ, `\usepackage`, or custom macros.
- **Currency `$`:** Never put two unescaped `$` currency signs on the same line (write `USD 5` or `\$5`).
- **Dark Mode colors:** Avoid hardcoding `#000000` or `#111827` for regular math text. Omit `\color` to inherit theme text color, or use mid-tone accents readable on both light and dark backgrounds (`#dc2626`, `#16a34a`, `#2563eb`, `#d97706`).
- **Inline SVG:** Put the entire `<svg ...>...</svg>` on **one single line** with no blank lines inside (blank lines break Markdown HTML blocks). Always include `viewBox="0 0 W H"` and `style="max-width:100%;height:auto;"`. Use `stroke="currentColor"` / `fill="currentColor"` for axes/labels. Never use `<script>`, `<style>`, `<foreignObject>`, `<iframe>`, external `<image>`, or inline event handlers (`onclick`, `onload`), as DOMPurify strips them.

### `t_blueprint_ujian` (exam types)

`id_jenis, nama_ujian, durasi_detik, rule_komposisi, free_trial, status_aktif`

- `id_jenis` is unique. `durasi_detik` is a positive integer (total exam seconds).
- `rule_komposisi` is a formula (cell D2) built from the rules sheet. Never write it. Manual edits are reverted automatically.
- `free_trial`: `1 = uji coba gratis 1x khusus dashboard (hilang setelah user mengambil salah satu free_trial, tidak bisa diulang). 0 = tryout biasa.`

### `rule_komposisi__t_blueprint_ujian` (exam composition)

`id_jenis, kategori, jumlah, kesulitan, budget_detik, skoring`: one row per category in an exam.

- `id_jenis` must exist in `t_blueprint_ujian`.
- `jumlah`: number of questions to draw from `kategori`.
- `kesulitan`: comma-separated `N%:condition`, percentages totalling exactly 100.
  - Conditions: `<8`, `>8`, `8-10` (inclusive), `5` (exact).
  - **No `>=` or `<=`**: the app reads `>=8` as `>8`. Use a range instead.
  - Band counts are `round(N% × jumlah)`. If a band lacks questions, the app silently fills the gap with any difficulty from that category.
- `budget_detik`: suggested seconds per question. Leave it out: it defaults to 20 (the app does not show it yet).
- `skoring`: `MUTLAK` (= `MUTLAK:5:0`), `MUTLAK:<correct>:<wrong>` (e.g. `MUTLAK:5:-5`), `GRADASI` (= `GRADASI:5:4:3:2:1`), or `GRADASI:a:b:c:d:e`.

### `t_paket_ujian` (pricing): read-only for agents

`id_paket, nama_paket, harga, kuota, jangka_waktu_hari, jangka_waktu_jam, deskripsi, featured, status_aktif`. Humans only.

## Auditing Paket Tryout

Goal: every paket (`t_blueprint_ujian` + its rows in `rule_komposisi__t_blueprint_ujian`) matches the questions that actually exist, and nothing is left half-built. Run it when the user asks, before activating a paket, and after a batch of new questions.

### 1. Collect

```sh
npm run sheet:status     # problems, coverage, to-do
npm run sheet:validate   # full list (orphans, unused kategori, capacity)
npm run sheet:coverage   # per paket and difficulty band: need vs active vs pending
```

Read `.cache/snapshot.json` for the raw rows.

### 2. Check every paket

| Check | How to tell | Severity |
|---|---|---|
| Active paket short of questions | coverage shows `WRITE n` on an `ACTIVE` paket, or validator `✗ ... session will be short` | Breaks tryouts now |
| Paket with no sections | `rule_komposisi` is `[]`, validator "has no rules" | Breaks it if activated |
| Orphan sections | validator "has no row in t_blueprint_ujian (orphan rule)" | Clutter; blocks nothing |
| Section kategori matches no question | coverage "has 0 active" and no bank kategori starts with it | Paket can never fill |
| Kategori spelled differently | section `TWK/Nasionalisme` vs bank `SKD/TWK/Nasionalisme`, or case/space differences | Same as above, easy fix |
| Questions no paket uses | validator `⚠ kategori "..." is not used by any rule` | Wasted questions |
| Difficulty band short | coverage line for a band shows `WRITE n` while the total is enough | App back-fills with other difficulties |
| Scoring mismatch | section `GRADASI` but its questions have one-letter keys, or the reverse (validator) | Wrong scores |
| Duration out of range | `durasi_detik / total jumlah` under 30 s or over 300 s per question | Probably a typo (minutes typed as seconds) |
| Flags | more than one `featured`; `free_trial` on a long full paket; `subscriber_only` (shown in the app as **Latihan Singkat**: no quota, masa aktif only) on a free trial | Ask the owner |

### 3. Align paket and questions

For each section, compare `jumlah` and the difficulty mix with the **active** questions in its kategori (a section kategori also takes every sub-kategori, `SKD/TIU` takes `SKD/TIU/Analitis`):

- **Enough active questions:** ready.
- **Enough only with pending ones:** approve the pending questions first (show them to the user).
- **Not enough:** write the missing questions for that kategori and band (see `AGENTS.md`, Bank Soal), or propose a smaller `jumlah`. Never lower `jumlah` without the user's yes.
- **Kategori mismatch:** edit the section's kategori to the spelling the bank uses (`sheet:push` update on `rule_komposisi__t_blueprint_ujian`, key `id_jenis` + `kategori` is the old value). If the bank is the one that is wrong, edit the questions' kategori instead. Ask which side is correct when unsure.

### 4. Who fixes what

| Fix | You (AI) | Person (sheet) |
|---|---|---|
| Write or approve questions | ✓ (after yes) | |
| Fix a section's kategori, jumlah, kesulitan, skoring | ✓ (`sheet:push` update, after yes) | or Atur Paket Tryout |
| Create a paket for orphan sections | ✓ (new `t_blueprint_ujian` row) | or Atur Paket Tryout → "buat ujiannya" |
| Delete orphan sections | | ✓ delete the rows in Bagian Soal Paket |
| Activate a paket | ✓ `sheet:activate-exam` (refused while short) | or Atur Paket Tryout |
| Deactivate a paket | | ✓ Atur Paket Tryout, untick Aktif |
| Prices, promos, flags like featured | | ✓ Penjualan & Promo / Atur Paket Tryout |

### 5. Report

One block per paket, plain words, most urgent first:

> **SKD TIU Analitis** (aktif): tidak siap. Bagian SKD/TIU/Analitis butuh 23 soal, ada 0 aktif. Usul: tulis 23 soal (sebaran kesulitan campur), atau nonaktifkan dulu lewat Atur Paket Tryout.
>
> **Bagian tanpa paket:** SKD_CPNS (3 bagian), SKD_TIU (1 bagian). Usul: buat paketnya, atau hapus barisnya di Bagian Soal Paket.
>
> **Soal tidak terpakai:** 30 soal SKD/TWK/Bahasa Indonesia. Usul: tambahkan bagian TWK ke sebuah paket.

Then ask which fixes to do, and do them one at a time with the usual preview and yes.

## Default status

In `t_bank_soal`, `status_aktif` defaults to `0`. New rows from the AI always get `0`; a row typed by hand gets `0` automatically when the cell is left empty, and an empty cell is exported as `0`. Only an approval sets `1`.

## Booleans

`status_aktif`, `free_trial`, and `featured` are `0` / `1`, not `TRUE` / `FALSE`.

## Capacity checks

The validator counts **active** questions per rule and band (mirroring `generateSession()` in the `tuntasin` repo):

- `✗` (snapshot audit) or `⚠` (when pushing drafts): an exam's category has fewer active questions than `jumlah`, so sessions will be short.
- `⚠`: a difficulty band is short and will be back-filled with other difficulties.

Pending (`status_aktif = 0`) questions are shown as `(+N pending review)` but don't count until activated.

## Maintainer notes

- Apps Script files live in `gscript/`. Every push to `main` deploys them with clasp (`.github/workflows/deploy.yml`) and updates the `sheet-webhook` deployment, so the web app URL stays the same.
- `worker/` deploys through Cloudflare Workers Builds (root directory `/worker/`).
- `gscript/webhook.js`: `doGet` (pull) and `doPost` (append, `action: "update"`). Auth is the `SHEET_WEBHOOK_TOKEN` script property.
- `gscript/setupSheets.js`: **TuntasIn → Pengaturan → Setup / format sheet** (removes the old Panduan tab, installs the open trigger for the panel and pop-up, tab order, protections, validation, colors) plus the `onEdit` guard for formula areas. Safe to re-run.
- The validator's parsing rules are copied from the app repo one level up: `../src/lib/server/services/sessionService.ts` (kesulitan) and `../src/lib/scoring.ts` (skoring). If either changes, update `cli/validate.mjs`.
