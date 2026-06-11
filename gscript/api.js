/**
 * Returns stored credentials to pre-fill the sidebar.
 */
function getWorkerUrl() {
  const props = PropertiesService.getScriptProperties().getProperties();
  return {
    workerUrl: props["WORKER_URL"] || "",
    hasToken: !!props["TOKEN_KEY"],
  };
}

/**
 * Saves Worker credentials from the sidebar UI.
 * @param {string} workerUrl - The Worker URL
 * @param {string} tokenKey - The Bearer Token Key obtained from OTP login
 */
function SetupCredentials(workerUrl, tokenKey) {
  const scriptProperties = PropertiesService.getScriptProperties();
  // Sanitize workerUrl to remove trailing slash
  const sanitizedUrl = workerUrl.endsWith("/") ? workerUrl.slice(0, -1) : workerUrl;
  scriptProperties.setProperties({
    WORKER_URL: sanitizedUrl,
    TOKEN_KEY: tokenKey,
  });
}
/**
 * Common function to handle fetch with Cloudflare Access token.
 */
function fetchWorker(path, payload) {
  const scriptProperties = PropertiesService.getScriptProperties();
  const workerUrl = scriptProperties.getProperty("WORKER_URL");
  const tokenKey = scriptProperties.getProperty("TOKEN_KEY");

  if (!workerUrl || !tokenKey) {
    throw new Error(
      "Missing Worker credentials. Please setup the Worker URL and Token Key first.",
    );
  }

  const url = `${workerUrl}${path}`;

  const options = {
    method: "post",
    headers: {
      Cookie: `CF_Authorization=${tokenKey}`,
      "Content-Type": "application/json",
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: false, // Don't follow to login page, catch the 302
  };

  const response = UrlFetchApp.fetch(url, options);
  const responseCode = response.getResponseCode();

  // 302 Found is Cloudflare Access redirecting to login
  // 401/403 are direct auth errors
  if (responseCode === 302 || responseCode === 401 || responseCode === 403) {
    throw new Error("AUTH_EXPIRED");
  }

  const responseText = response.getContentText();
  
  // If we somehow got HTML back (e.g. if followRedirects was true or Cloudflare served an error page)
  if (responseText.trim().startsWith("<") || responseText.includes("cloudflareaccess.com")) {
     throw new Error("AUTH_EXPIRED");
  }

  const jsonResponse = JSON.parse(responseText);

  if (!jsonResponse.success) {
    Logger.log(`Worker Error (${path}): ${jsonResponse.error}`);
    // Check if the worker itself returned an auth error in its JSON
    if (jsonResponse.error && jsonResponse.error.toLowerCase().includes("auth")) {
        throw new Error("AUTH_EXPIRED");
    }
    throw new Error(`Worker Request Failed: ${jsonResponse.error}`);
  }

  return jsonResponse;
}

/**
 * Imports data from a D1 table.
 */
function importFromD1(table) {
  return fetchWorker("/export", { table: table });
}

/**
 * Exports data to a D1 table using batch operations.
 */
function exportToD1(action, table, headers, rows) {
  return fetchWorker("/import", {
    action: action,
    table: table,
    headers: headers,
    rows: rows,
  });
}
/**
 * Wrapper function for UI to import multiple tables.
 *
 * @param {Array<string>} tables - List of table names to import.
 */
function uiBulkImport(tables) {
  const results = [];
  tables.forEach((table) => {
    try {
      readFromD1ToSheet(table);
      results.push(`${table}: OK`);
    } catch (e) {
      results.push(`${table}: Error - ${e.message}`);
    }
  });
  return results.join("\n");
}

/**
 * Wrapper function for UI to export multiple tables.
 *
 * @param {Array<string>} tables - List of table names to export.
 */
function uiBulkExport(tables) {
  const results = [];
  tables.forEach((table) => {
    // Skip export for read-only table
    if (table === "t_log_transaksi" || table === "rekap_pembayaran") {
      results.push(`${table}: Skipped (Read-only)`);
      return;
    }

    // Determine action: t_bank_soal is 'insert', others are 'replace'
    const action = table === "t_bank_soal" ? "insert" : "replace";

    try {
      const res = writeFromSheetToD1(table, action);
      results.push(res);
    } catch (e) {
      results.push(`${table}: Error - ${e.message}`);
    }
  });
  return results.join("\n");
}
