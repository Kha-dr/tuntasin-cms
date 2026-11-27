# TuntasIn Content Sheet

All the content of the TuntasIn tryout app (questions, exams, packages, promos, blogs) is managed in one Google Sheet. When the sheet is ready, it is sent to the app with one click.

## How it works

1. **Add content.** Type it into the sheet yourself, or ask an AI assistant to add it for you.
2. **New rows wait for review.** Anything the AI adds is marked as not active (`status_aktif = 0`) and shows in **yellow**. Students do not see it yet.
3. **Check and approve.** Read each yellow row. If it is correct, change `status_aktif` to `1`.
4. **Send to the app.** In the sheet menu, click **TuntasIn → D1 Sync (Export / Import) → Export to D1**.

> Before step 4, remove any filters in the sheet. Rows hidden by a filter are **not** sent.

## Rules that keep the app working

- **Do not type in the `rule_komposisi` column** of `t_blueprint_ujian`. It fills itself. If you type there, your change is undone automatically.
- **Do not edit the hidden `json_builder` tab.** It does the calculations.
- **Red cells** mean something is missing. Fill them in before approving.
- **Prices** (`t_paket_ujian`) are only changed by the owner, never by the AI.
- The **`Panduan`** tab in the sheet explains every column.

## Using an AI assistant

Ask the sheet owner for two things: the **web app link** and the **access code**. Then give your AI assistant (Claude, ChatGPT, Gemini…) this message:

> Clone `https://github.com/Kha-dr/tuntasin-cms`, run `npm run sheet:init` with this link `<web app link>` and this code `<access code>`, read `CMS_GUIDE.md`, then help me add questions to the tryout sheet.

After that, just tell it what you want, for example: *"Add 10 medium questions about Risiko Fraud."* The AI checks its work before adding anything, and everything it adds still waits for your review.

Keep the access code private. Anyone with it can add rows to the sheet.

---

## For the developer

- **Content rules and the AI workflow:** [`CMS_GUIDE.md`](CMS_GUIDE.md)
- **`gscript/`:** Apps Script for the sheet. Pushing to `main` uploads it and updates the web app automatically (`.github/workflows/deploy.yml`, needs the `CLASSP_CONFIG` secret from `clasp login` of the sheet owner).
- **`worker/`:** Cloudflare Worker that writes to the D1 database (`npx wrangler deploy`).
- **`cli/`:** the `npm run sheet:*` commands the AI uses (Node 20.12+, no install needed).
- **One-time setup:**
  1. Add the access code as `SHEET_WEBHOOK_TOKEN` in Apps Script → Project Settings → Script Properties. Make it with `openssl rand -hex 32`, or in PowerShell 7: `[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()`.
  2. Push to `main`. The web app link appears in the GitHub Actions run summary.
  3. In the sheet, click **TuntasIn → Setup / Format Sheets** once and accept the permission prompt.
