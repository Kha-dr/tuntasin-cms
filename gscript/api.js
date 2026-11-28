// The sheet (sidebar, webhook, AI) reaches the Worker with a Cloudflare Access
// service token, so nobody has to log in. Both values live in Script Properties.
const SERVICE_ID_KEY = "ACCESS_CLIENT_ID";
const SERVICE_SECRET_KEY = "ACCESS_CLIENT_SECRET";

/** Sidebar start-up: is the Worker reachable with the stored service token? */
function getWorkerUrl() {
  const props = PropertiesService.getScriptProperties().getProperties();
  const configured = !!(props.WORKER_URL && props[SERVICE_ID_KEY] && props[SERVICE_SECRET_KEY]);
  return { workerUrl: props.WORKER_URL || "", configured: configured, error: configured ? workerAuthError_() : "" };
}

/** "" when the Worker accepts the service token, otherwise a plain reason. */
function workerAuthError_() {
  try {
    fetchWorker("/export", { table: "CHECK_AUTH" });
    return "";
  } catch (e) {
    // Any answer from the Worker itself (e.g. "Invalid table name") means auth passed.
    return e.message === "AUTH_FAILED" ? "Cloudflare Access rejected the service token. Check the Client ID/Secret and that the Access policy allows it." : "";
  }
}

function fetchWorker(path, payload) {
  const props = PropertiesService.getScriptProperties();
  const workerUrl = props.getProperty("WORKER_URL");
  const clientId = props.getProperty(SERVICE_ID_KEY);
  const clientSecret = props.getProperty(SERVICE_SECRET_KEY);
  if (!workerUrl || !clientId || !clientSecret) {
    throw new Error("NOT_CONFIGURED");
  }

  const response = UrlFetchApp.fetch(`${workerUrl}${path}`, {
    method: "post",
    headers: {
      "CF-Access-Client-Id": clientId,
      "CF-Access-Client-Secret": clientSecret,
      "Content-Type": "application/json",
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
    followRedirects: false, // a rejected token answers with a redirect to the login page
  });
  const code = response.getResponseCode();
  const text = response.getContentText();
  if (code === 302 || code === 401 || code === 403 || text.trim().startsWith("<")) {
    throw new Error("AUTH_FAILED");
  }

  const json = JSON.parse(text);
  if (!json.success) {
    if (json.error === "Unauthorized") throw new Error("AUTH_FAILED");
    throw new Error(`Worker Request Failed: ${json.error}`);
  }
  return json;
}

/**
 * Imports data from a D1 table.
 */
function importFromD1(table, offset, limit) {
  const payload = { table: table };
  if (offset !== undefined) payload.offset = offset;
  if (limit !== undefined) payload.limit = limit;
  return fetchWorker("/export", payload);
}

/**
 * Exports data to a D1 table using batch operations.
 */
function exportToD1(action, table, headers, rows, isFirstChunk) {
  return fetchWorker("/import", {
    action: action,
    table: table,
    headers: headers,
    rows: rows,
    isFirstChunk: !!isFirstChunk,
  });
}
