# Cloudflare D1 & Google Sheets Monorepo

This monorepo contains a custom integration that connects Google Sheets natively to a Cloudflare D1 SQL database using a secure proxy architecture protected by Cloudflare Access.

## Project Structure
- `gscript/`: The Google Apps Script project containing the custom sidebar UI and backend logic to map sheets to D1 tables.
- `worker/`: The Cloudflare Worker that acts as a secure proxy to query your D1 database.
- `test.js` & `test-gscript.js`: Local Node.js test environments for validating logic without deploying.

---

## Part 1: Deploying the Cloudflare Worker

### Prerequisites
1. You must have a Cloudflare account.
2. Install [Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/) via npm:
   ```bash
   npm install -g wrangler
   ```

### Deployment Steps
1. Login to Cloudflare:
   ```bash
   npx wrangler login
   ```
2. Create your D1 Database:
   ```bash
   npx wrangler d1 create my-database
   ```
   *Take note of the `database_id` outputted by the command.*
3. Update `worker/wrangler.toml`:
   Replace the `database_id` under `[[d1_databases]]` with the ID from the previous step.
4. Deploy the worker:
   ```bash
   cd worker
   npx wrangler deploy
   ```
   *Take note of your deployed Worker URL.*

### Securing the Worker with Cloudflare Access
To ensure no unauthorized access to your database, you must protect your Worker URL.
1. Go to your **Cloudflare Zero Trust Dashboard** > **Access** > **Applications**.
2. Click **Add an Application** and select **Self-hosted**.
3. Set the application name and assign the **Application Domain** to the URL of your newly deployed worker.
4. Create an Access Policy allowing access via **One-Time PIN (OTP)**.

---

## Part 2: Deploying the Google Apps Script

### Prerequisites
1. You must have a Google Account and a new or existing Google Sheet.
2. Install [Clasp](https://github.com/google/clasp) via npm:
   ```bash
   npm install -g @google/clasp
   ```

### Deployment Steps
1. Login to Google (this will open a browser window):
   ```bash
   clasp login
   ```
2. Link your Google Sheet:
   Navigate to your Google Sheet, open `Extensions` > `Apps Script`. Click the gear icon (Project Settings) and copy the **Script ID**.
3. Update the clasp configuration:
   Open `.clasp.json` at the root of this repo and replace `scriptId` with your copied ID.
4. Push the code:
   ```bash
   clasp push
   ```

---

## Part 3: Using the Integration in Google Sheets

1. Open your Google Sheet.
2. You will see a new custom menu at the top called **Cloudflare D1**. Click it and select **Open Sidebar**.
3. Go to the **Setup Credentials** section.
4. Enter your **Worker URL** (e.g., `https://my-worker.my-account.workers.dev`).
5. Click **Login to Worker to get Token**.
   - This opens a new tab pointing to your Worker's `/login` route.
   - You will be prompted by Cloudflare Access to enter your email and a One-Time PIN.
   - Once logged in, the screen will display your extracted `CF_Authorization` **Token Key**.
6. Copy that **Token Key**, paste it into the Sidebar input, and click **Save Credentials**.
7. You can now use the **D1 Operations** section to seamlessly Read and Write data between your sheet and your D1 database!

---

## Local Testing
This repository includes local mocks for both the Google Apps Script side and the Cloudflare Worker side.
Run the tests using standard npm commands from the root directory:

```bash
npm install
npm test
```