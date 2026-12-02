# TuntasIn Content Sheet

All the content of the TuntasIn tryout app (questions, exams, packages, promos, blogs) is managed in one Google Sheet. When the sheet is ready, it is sent to the app with one click.

## How it works

1. **Add content.** Type it into the sheet yourself, or ask an AI assistant to add it for you.
2. **New rows wait for review.** Anything the AI adds is marked as not active (`status_aktif = 0`) and shows in **yellow**. Students do not see it yet.
3. **Check and approve.** Click **View Soal** (it opens on the questions waiting for review). Each waiting question is shown exactly as students will see it (tryout view) and as it appears after the tryout (review view, with the answer key and explanation). Click **Setujui** on each good one, or tick several and approve them together.
4. **Send to the app.** Click **Kirim ke aplikasi**. It shows which tabs changed and how (new, changed, deleted), sends only those, and checks the app matches.

When the sheet opens, a pop-up offers the AI prompt and the task list, and the **TuntasIn panel** on the right shows the tools for whatever tab you are on. Exams are made in **Atur Paket Tryout**, no codes to type.

> Before step 4, remove any filters in the sheet. Rows hidden by a filter are **not** sent.

**Archiving a question:** open it (click its row, then **Pratinjau soal** in the panel, or **View Soal**), click **Arsipkan** (status 0, row hidden), then **Kirim ke aplikasi**. Hidden questions move to the **Arsip** filter, and sending still includes them, so the `0` reaches the app. Never delete a question row: students' past tryouts point to its `id`.

## Tab names

The tabs have plain names. The developer and the AI use the table names on the right.

| Tab in the sheet | Table / CLI name |
|---|---|
| Bank Soal | `t_bank_soal` |
| Paket Tryout | `t_blueprint_ujian` |
| Bagian Soal Paket (hidden) | `rule_komposisi__t_blueprint_ujian` |
| Harga Paket | `t_paket_ujian` |
| Kode Promo | `t_promo` |
| Aturan Referral | `t_referral_config` |
| Blog | `t_blogs` |
| Janji Layanan | `t_sla` |
| Laporan Soal | `t_feedback_soal` |
| Rekap Penjualan | `rekap_pembayaran` |
| Akun Mencurigakan | `akun_mencurigakan` |
| Log Perubahan | `log_perubahan` |

## Rules that keep the app working

- **Do not type in the `rule_komposisi` column** of `t_blueprint_ujian`. It fills itself. If you type there, your change is undone automatically.
- **Do not edit the hidden `json_builder` tab.** It does the calculations.
- **Red cells** mean something is missing. Fill them in before approving.
- **Prices** (`t_paket_ujian`) are changed by people in the sheet, never by the AI (the AI's web app refuses it).
- Hover over any **column header** to see what goes in it, with an example.
- The **TuntasIn panel** explains the tab you are on: what each column means and what changing it does.
- Every change made by the AI is recorded in the **`log_perubahan`** tab.

## Staying safe

- **Full-page CMS:** Soal and Paket Tryout also open as a web page (main area + the TuntasIn panel on the right), only for people who can edit the sheet. The developer deploys it with `npm run sheet:deploy-ui` (prints the link; the deployment id is kept in `.ui-deployment`). Each person approves the Google permission once.
- **Blog images:** on the Blog tab, click **Unggah gambar** in the panel. The image is stored at `img.tuntasin.site` (Cloudflare R2 bucket `tuntasin-img`) and the Markdown is copied; paste it into `konten_markdown`. The first image becomes the card cover.
- **Health check:** **TuntasIn → Pengaturan → Cek kesehatan sekarang** lists problems that would break a tryout (an active exam without enough questions or rules, a broken formula), on screen. The AI agent runs the same check with `npm run sheet:doctor`. The sheet sends no email.
- **Undo a bad export:** before every export, the database keeps a copy of the previous version of that table (named `bak_<table>`). The developer can put it back for that one table without touching student data, see below.

## Using an AI assistant

Ask the sheet owner for two things: the **web app link** and the **access code**. Then give your AI assistant (Claude, ChatGPT, Gemini…) this message:

> Run `git clone --depth 1 --branch agent https://github.com/Kha-dr/tuntasin-cms`, then `npm run sheet:init` with this link `<web app link>` and this code `<access code>`, then follow `AGENTS.md`.

The `agent` branch holds only what the AI needs (the CLI and its instructions). A GitHub Action rebuilds it from `main` whenever those files change.

After that, just tell it what you want, for example: *"Add 10 medium questions about Risiko Fraud."* The AI starts by telling you what the sheet needs, checks its own work, and shows you every question before adding it. When you say yes, it can also approve the questions and send them to the app, then confirms the app matches the sheet. If something breaks, ask it *"cek ada masalah apa"*: it checks the database connection, the sheet, and the app for you.

The AI can never change prices, promos or blogs, delete rows, or remove anything from the app.

Keep the access code private. Anyone with it can add, approve and send questions.

---

## For the developer

- **What the AI does when your friend opens it:** [`AGENTS.md`](AGENTS.md) (shows the sheet status and a menu first)
- **Content rules and the AI workflow:** [`CMS_GUIDE.md`](CMS_GUIDE.md)
- **`gscript/`:** Apps Script for the sheet. Pushing to `main` uploads it and updates the web app automatically (`.github/workflows/deploy.yml`, needs the `CLASSP_CONFIG` secret from `clasp login` of the sheet owner).
- **`worker/`:** Cloudflare Worker that writes to the D1 database (`npx wrangler deploy`).
- **`cli/`:** the `npm run sheet:*` commands the AI uses (Node 20.12+, no install needed).
- **Restore one content table after a bad export** (student data is not touched):
  ```sh
  cd worker
  npx wrangler d1 execute tuntasin_db --remote --command "DELETE FROM t_paket_ujian; INSERT INTO t_paket_ujian SELECT * FROM bak_t_paket_ujian;"
  ```
  Replace `t_paket_ujian` with the table you need. The backup always holds the version from just before the last export of that table.
- **Do not use D1 Time Travel for content mistakes.** It restores the whole database, so payments, sessions and sign-ups made after that moment would be lost. Keep it for real disasters.
- **One-time setup:**
  1. Add the access code as `SHEET_WEBHOOK_TOKEN` in Apps Script → Project Settings → Script Properties. Make it with `openssl rand -hex 32`, or in PowerShell 7: `[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()`.
  2. Push to `main`. The web app link appears in the GitHub Actions run summary.
  3. In the sheet, click **TuntasIn → Pengaturan → Setup / format sheet** once and accept the permission prompt.
  4. **Connect the database (no login needed afterwards).** In Cloudflare Zero Trust:
     1. **Access controls → Service credentials → Service Tokens → Create Service Token**, name it `tuntasin-sheet`, duration *Non-expiring*. Copy the **Client ID** and **Client Secret** (the secret is shown only once).
     2. **Access controls → Applications →** the `tuntasin-cms` Worker app **→ Policies → Add a policy**: Action **Service Auth**, Include **Service Token** = `tuntasin-sheet`. Save it and make sure the app uses it.
     3. In the sheet: **Extensions → Apps Script → Project Settings → Script Properties**, add:

        | Property | Value |
        |---|---|
        | `WORKER_URL` | `https://tuntasin-cms.khadr.workers.dev` |
        | `ACCESS_CLIENT_ID` | the Client ID (ends in `.access`) |
        | `ACCESS_CLIENT_SECRET` | the Client Secret |

        You can delete the old `TOKEN_KEY` property.

     To revoke access, delete the service token in Cloudflare. To replace it, update the two `ACCESS_CLIENT_*` values.
