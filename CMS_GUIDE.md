# Sheet CMS Guide

Content for the TuntasIn tryout app lives in a Google Sheet and is exported to Cloudflare D1 from the sheet's sidebar. This repo has a small CLI that lets a person or an AI agent add rows to that sheet through an Apps Script web app, behind a deterministic validator.

**Agents: what you may and may not do**

- You may **append new rows** and **edit existing rows** in `t_bank_soal`, `t_blueprint_ujian` and `rule_komposisi__t_blueprint_ujian`, only through `npm run sheet:push`.
- New and edited questions/exams always end up with `status_aktif = 0`. A human reviews and activates them. Never tell the user a row is live.
- Every edit is recorded in the `log_perubahan` tab (time, row key, column, old value, new value).
- You cannot delete rows, change `id`, `status_aktif`, `rule_komposisi` or a row's key columns, or touch `t_paket_ujian` (prices). The webhook refuses all of these. To retire a question, ask the human to set `status_aktif = 0`.
- Never print or commit `.env`.

## Setup

```sh
npm run sheet:init                       # prompts for the two values
npm run sheet:init -- --url=https://script.google.com/macros/s/<id>/exec --token=<token>
```

This writes `.env` (gitignored) and runs a test pull. Requires Node 20.12+. No `npm install` needed: there are no dependencies.

## Workflow

1. `npm run sheet:pull`: saves the current sheet to `.cache/snapshot.json`. Read it to learn existing categories, difficulty spread and wording style before drafting.
2. Write new rows to a drafts file, e.g. `drafts/2026-11-28-skb-kka.json` (format below).
3. `npm run sheet:validate drafts/<file>.json`: fix every `✗` error. Warnings (`⚠`) are informational.
4. `npm run sheet:push drafts/<file>.json`: re-pulls, re-validates, aborts on any error, then appends.
5. A human reviews the amber rows in the sheet, sets `status_aktif = 1`, clears all filters, and runs **TuntasIn → D1 Sync (Export / Import) → Export to D1**. Rows hidden by a filter are **not** exported, except in `t_bank_soal`, which always sends every row (hidden rows there are retired questions with `status_aktif = 0`, and the review dialog skips them).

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
      "kesulitan": "70%:<8,30%:8-10", "budget_detik": 60, "skoring": "MUTLAK:5:0" }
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
- `budget_detik`: suggested seconds per question (integer).
- `skoring`: `MUTLAK` (= `MUTLAK:5:0`), `MUTLAK:<correct>:<wrong>` (e.g. `MUTLAK:5:-5`), `GRADASI` (= `GRADASI:5:4:3:2:1`), or `GRADASI:a:b:c:d:e`.

### `t_paket_ujian` (pricing): read-only for agents

`id_paket, nama_paket, harga, kuota, jangka_waktu_hari, jangka_waktu_jam, deskripsi, featured, status_aktif`. Humans only.

## Booleans

`status_aktif`, `free_trial`, and `featured` are `0` / `1`, not `TRUE` / `FALSE`.

## Capacity checks

The validator counts **active** questions per rule and band (mirroring `generateSession()` in the `tuntasin` repo):

- `✗` (snapshot audit) or `⚠` (when pushing drafts): an exam's category has fewer active questions than `jumlah`, so sessions will be short.
- `⚠`: a difficulty band is short and will be back-filled with other difficulties.

Pending (`status_aktif = 0`) questions are shown as `(+N pending review)` but don't count until activated.

## Maintainer notes

- Apps Script files live in `gscript/` and are pasted into the sheet's Apps Script project manually (no clasp).
- `gscript/webhook.js`: `doGet` (pull) and `doPost` (append). Auth is the `SHEET_WEBHOOK_TOKEN` script property. After editing it, use **Deploy → Manage deployments → Edit → New version**, or the URL keeps serving old code.
- `gscript/setupSheets.js`: **TuntasIn → Setup / Format Sheets** (Panduan tab, protections, validation, colors) plus the `onEdit` guard for formula areas. Safe to re-run.
- The validator's parsing rules are copied from `tuntasin/src/lib/server/services/sessionService.ts` (kesulitan) and `tuntasin/src/routes/review/[id]/+page.svelte` (skoring). If either changes, update `cli/validate.mjs`.
