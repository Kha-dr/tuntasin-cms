# Plan: AI-Agent-Friendly CMS & Validator for `tryout-sheet-d1`

This plan outlines how to make the Google Sheets CMS (`t_bank_soal`, `t_blueprint_ujian`, `rule_komposisi__t_blueprint_ujian`, `t_paket_ujian`) safe and easy for both you and your friend's AI agent to manage without breaking formulas or D1 sync.

---

## 1. Formula Improvements in Google Sheets (Zero Dragging Needed)

### A. `json_builder` Header `ARRAYFORMULA`
Instead of dragging a per-row formula down `json_builder!B:B`, put a single `ARRAYFORMULA` in row 1 of `json_builder` (adjust column letters to match `rule_komposisi__t_blueprint_ujian`):

```excel
={"json"; ARRAYFORMULA(IF(A2:A=""; ""; "{""kategori"":""" & B2:B & """,""kesulitan"":""" & C2:C & """,""jumlah"":" & D2:D & ",""budget_detik"":" & E2:E & ",""skoring"":""" & F2:F & """}"))}
```

- New rows appended by any human or AI agent to `rule_komposisi__t_blueprint_ujian` immediately get their JSON string without dragging formulas.
- **Locale check:** Keep `jumlah` and `budget_detik` as plain integers so Indonesian locale formatting never turns decimals into commas inside JSON.

### B. `t_blueprint_ujian.rule_komposisi` Auto-Fill with `BYROW` + `LAMBDA`
`TEXTJOIN` + `FILTER` does not work inside `ARRAYFORMULA`, but Google Sheets supports `BYROW` + `LAMBDA` in the header cell of `rule_komposisi`:

```excel
={"rule_komposisi"; BYROW(A2:A; LAMBDA(id; IF(id=""; ""; "[" & TEXTJOIN(","; TRUE; IFERROR(FILTER(json_builder!B:B; json_builder!A:A=id); "")) & "]")))}
```

- Adding a new row to `t_blueprint_ujian` (leaving `rule_komposisi` blank) automatically computes the JSON array as soon as matching rows exist in `rule_komposisi__t_blueprint_ujian`.
- Because `gscript/sheets.js` exports `effectiveValue` (and `gscript/api.js` already skips importing `t_blueprint_ujian` from D1 so formulas aren't overwritten), this integrates cleanly with the existing Worker export/import flow.

---

## 2. Zero-GCP Connection: Apps Script Web App (`gscript/webhook.js`)

Instead of requiring Google Cloud Console, OAuth, or Service Account JSON keys for every collaborator, reuse the existing `gscript/` Apps Script project attached to the Sheet:

1. **Apps Script Properties (`Project Settings -> Script Properties`)**:
   - Store `SHEET_WEBHOOK_TOKEN` (generated once via `openssl rand -hex 32`) alongside `WORKER_URL` and `TOKEN_KEY`.
2. **Deploy `gscript` as Web App (`Deploy -> New deployment -> Web app`)**:
   - Execute as: **Me** (sheet owner).
   - Who has access: **Anyone** (protected in code by `SHEET_WEBHOOK_TOKEN`).
   - Copy the resulting `https://script.google.com/macros/s/.../exec` URL as `SHEET_WEBHOOK_URL`.
3. **Endpoints in `gscript/webhook.js`**:
   - `doGet(e)` — verifies `token` (`SHEET_WEBHOOK_TOKEN`) and returns JSON for `t_bank_soal`, `t_blueprint_ujian`, `rule_komposisi__t_blueprint_ujian`, and `t_paket_ujian` (including computed `effectiveValue` + active sheet headers).
   - `doPost(e)` — verifies `token` (`SHEET_WEBHOOK_TOKEN`), enforces append-only on `t_bank_soal` / `t_blueprint_ujian` / `rule_komposisi__t_blueprint_ujian`, forces `status_aktif = FALSE` on newly appended rows, and refuses to write to formula columns (`t_blueprint_ujian.rule_komposisi`, `json_builder`) or `t_paket_ujian.harga`.

---

## 3. Deterministic Validator + CLI (`cli/` in `tryout-sheet-d1`)

Add a lightweight Node CLI (zero Google Cloud dependencies — just `fetch` against `SHEET_WEBHOOK_URL` using `SHEET_WEBHOOK_TOKEN` from `.env`):

### Commands
1. `npm run sheet:init`
   - Interactive 1-step setup: asks for `SHEET_WEBHOOK_URL` and `SHEET_WEBHOOK_TOKEN`, writes `.env`, runs `sheet:pull` to verify connection, and links/copies `SKILL.md` for local AI agents.
2. `npm run sheet:pull`
   - Calls `doGet` on `SHEET_WEBHOOK_URL` and saves `t_bank_soal`, `t_blueprint_ujian`, `rule_komposisi__t_blueprint_ujian`, and `t_paket_ujian` into `.cache/snapshot.json` (gitignored).
3. `npm run sheet:validate <file-or-snapshot>`
   - Runs strict deterministic checks and prints a row-by-row error/warning report:
     - **`t_bank_soal`**:
       - Exact column order & required fields (`kategori`, `kesulitan`, `soal`, `opsi_a..e`, `kunci_jawaban`, `penjelasan_jawaban`, `alasan_a..e`).
       - `kesulitan` is integer `1..10`.
       - Auto-strips accidental `A. ` / `a) ` prefixes from `opsi_a..e`.
       - `kunci_jawaban` matches `MUTLAK` (`^[A-E]$`) or `GRADASI` (5 unique letters `A,B,C,D,E`).
       - Duplicate question detection (normalized text similarity/exact match).
     - **`rule_komposisi__t_blueprint_ujian` & `t_blueprint_ujian`**:
       - Valid `kesulitan` distribution syntax (e.g. `75%:<8, 25%:>=8` totaling `100%`) and valid `skoring` (`MUTLAK:x:y` or `GRADASI:5:4:3:2:1`).
       - Every `id_jenis` in `rule_komposisi__t_blueprint_ujian` exists in `t_blueprint_ujian` (no orphan rules).
       - Every active blueprint has `>= 1` rule row (no empty `[]` blueprints).
       - `durasi_detik` > 0; valid booleans (`featured`, `subscriber_only`, `status_aktif`).
     - **Cross-table checks**:
       - Each rule's `kategori` prefix matches enough active questions in `t_bank_soal` for each difficulty band (`>= jumlah`) so `sessionService.generateSession()` never produces a short tryout.
       - Scoring type matches the question keys in that category (`GRADASI` rules only match 5-letter keys).
     - **`t_paket_ujian`**:
       - Non-negative integers for `harga`, `kuota`, `jangka_waktu_hari`; unique `id_paket`; at most one `featured = TRUE`.
4. `npm run sheet:push <validated-file>`
   - Re-runs `sheet:validate` (aborts on any error).
   - Appends only new rows via `doPost` with `status_aktif = FALSE`.
   - Never overwrites existing rows, formula columns, or `t_paket_ujian.harga`.

---

## 4. Zero-Friction Onboarding for Your Friend + Any AI Agent

Include `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` (all pointing to `CMS_GUIDE.md` + `SKILL.md`) right in the root of `tryout-sheet-d1`, so any AI agent automatically knows the schema and workflow as soon as it opens the repo.

Instead of manual setup steps, your friend only needs to paste **one prompt** + the 2 `.env` values into their AI agent:

> *"Clone `<repo-url>`, run `npm install && npm run sheet:init` using `SHEET_WEBHOOK_URL=...` and `SHEET_WEBHOOK_TOKEN=...`, read `CMS_GUIDE.md`, and you're ready to help me manage `t_bank_soal` and `t_blueprint_ujian`."*

---

## 5. In-Sheet Guide (`Panduan` Tab + Cell Notes Inside Google Sheets)

So anyone opening the Google Sheet directly (you, your friend, or a future editor) sees the workflow without leaving the spreadsheet, add a dedicated **`Panduan`** tab (first tab) plus lightweight cell protections/notes:

1. **`Panduan` Tab Contents**:
   - **Quick Workflow (4 Steps):**
     1. Pull latest sheet data (`npm run sheet:pull`) or draft rows with AI agent.
     2. Validate before pushing (`npm run sheet:validate <file>`).
     3. Push new draft rows (`npm run sheet:push <file>`) -> lands with `status_aktif = FALSE`.
     4. Human review: filter `status_aktif = FALSE`, check formulas/answers, flip to `TRUE`, then sync via **Sidebar -> Export to D1**.
   - **Per-Sheet Rules & Warnings:**
     - `t_bank_soal`: Do not put `A.`/`B.` prefixes in `opsi_a..e`; `kesulitan` must be `1–10`; `kunci_jawaban` is `A–E` (`MUTLAK`) or 5 unique letters `B,A,E,C,D` (`GRADASI`); `kategori` must match a prefix in `rule_komposisi__t_blueprint_ujian`.
     - `t_blueprint_ujian`: **Never edit `rule_komposisi` manually** (auto-generated from `rule_komposisi__t_blueprint_ujian`). **Never run Import from D1** on this sheet (skipped automatically to protect formulas).
     - `rule_komposisi__t_blueprint_ujian`: One row per rule linked by `id_jenis`; percentages in `kesulitan` must total `100%`; `budget_detik` and `jumlah` must be plain integers.
     - `t_paket_ujian`: `harga`, `kuota`, `jangka_waktu_hari` are human-edited only (never modified by AI agents).
   - **Setup Info Box:** Where to find `SHEET_WEBHOOK_URL` (`Deploy -> Manage deployments`), `SHEET_WEBHOOK_TOKEN` (`Project Settings -> Script Properties`), and the copy-paste onboarding prompt for your friend's AI agent.
2. **Sheet-Level Guardrails**:
   - Add **Data -> Protected sheets and ranges** warning-only protection on `t_blueprint_ujian!rule_komposisi` and `json_builder` so accidental manual edits trigger a confirmation prompt.
   - Add **Insert Note** tooltips on row 1 headers of `t_bank_soal` and `rule_komposisi__t_blueprint_ujian` showing example values.

---

## 6. Google Sheets Setup & Ergonomics (Easier Day-to-Day Management)

Make the spreadsheet itself harder to break and faster to review:

1. **Tab Order & Color Coding**:
   - **Tab 1 (`Panduan`)** — Gray/Blue: instructions, setup box, and quick links.
   - **Content Tabs (Green)** — `t_bank_soal`, `t_blueprint_ujian`, `rule_komposisi__t_blueprint_ujian`, `t_paket_ujian`, `t_promo`, `t_blogs`, `t_sla`.
   - **Read-Only / Logs (Orange/Red)** — `rekap_pembayaran`, `t_feedback_soal`, `t_referral_config`.
   - **Formula Engine (Purple, can be hidden)** — `json_builder` (keeps accidental edits away while formulas keep working).

2. **Per-Tab Formatting & View Defaults**:
   - **Freeze Row 1** (`View -> Freeze -> 1 row`) + **Filter** enabled on every content tab.
   - **Saved Filter Views** on `t_bank_soal` and `t_blueprint_ujian`:
     - `Pending Review` (`status_aktif = FALSE`) — jump straight to new AI-pushed drafts in 1 click.
     - `Active Only` (`status_aktif = TRUE`).
   - **Plain Text / Integer Formats**:
     - Set `t_bank_soal.kesulitan`, `t_blueprint_ujian.durasi_detik`, `rule_komposisi__t_blueprint_ujian.jumlah` and `budget_detik` to **Number -> Plain integer (`0`)** so Google Sheets never converts `1-10` into a date or adds `,` decimals.
     - Set `t_bank_soal.kunci_jawaban` and `rule_komposisi__t_blueprint_ujian.kesulitan` to **Plain Text** (`@`).

3. **Data Validation & Checkboxes**:
   - Render boolean columns (`status_aktif`, `featured`, `subscriber_only`) as **Insert -> Checkbox** (`TRUE`/`FALSE`).
   - `t_bank_soal.kesulitan`: Data validation **Number between 1 and 10**.
   - `rule_komposisi__t_blueprint_ujian.id_jenis`: Data validation **Dropdown (from a range)** pointing to `=t_blueprint_ujian!A2:A` so typos can't create orphan rules.
   - `rule_komposisi__t_blueprint_ujian.kategori`: Dropdown or helper list derived from `t_bank_soal` prefixes.

4. **Conditional Formatting (Visual Red Flags)**:
   - Highlight `status_aktif = FALSE` rows in soft yellow/amber so unreviewed AI drafts stand out immediately.
   - Highlight blank required cells (`soal`, `opsi_a..e`, `kunci_jawaban`, `alasan_a..e`) in soft red.
   - Highlight `t_blueprint_ujian.rule_komposisi = "[]"` in red so an empty blueprint is impossible to miss before exporting to D1.

5. **Optional One-Click Sheet Formatter (`gscript/setupSheets.js`)**:
   - Add an Apps Script menu action (**TuntasIn -> Setup / Format Sheets**) that automatically creates/updates the `Panduan` tab, freezes header rows, applies checkboxes, sets warning-only protections on formula columns, and configures conditional formatting in one click.

---

## 7. Recommended Cleanup in `gscript/` & `worker/` (Optional)

- **`worker/src/routes/import.js`**: Currently `"replace"` runs `DELETE FROM ${table}` and `"insert"` runs `INSERT OR REPLACE` inside a single `env.DB.batch(statements)` call. When `t_bank_soal` grows large, keep chunk sizes conservative (`<= 100` rows per batch) and consider adding a `dryRun` or schema-check guard before `DELETE FROM`.
- **`gscript/api.js`**: Keep the `t_blueprint_ujian` import skip (`Skipped Jangan di ganti Rumusnya`) and add `rule_komposisi__t_blueprint_ujian` to `uiBulkImport` ignore list so nobody accidentally clears it.
