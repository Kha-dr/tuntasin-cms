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
    return e.message.indexOf("AUTH_FAILED") === 0 ? authHelp_(e.message) : "";
  }
}

// Where the request was stopped, in words the owner can act on.
function authHelp_(message) {
  if (message.indexOf("AUTH_FAILED: access") === 0) {
    return "Cloudflare Access did not accept the service token (redirected to the login page). In Zero Trust, the Worker's Access application needs a policy with Action \"Service Auth\" that includes this token, and ACCESS_CLIENT_ID / ACCESS_CLIENT_SECRET must be that token's values.";
  }
  return `Access let the request through, but the Worker rejected it (${message.replace("AUTH_FAILED: worker: ", "")}). Check ACCESS_AUD and ACCESS_TEAM_DOMAIN in worker/wrangler.toml.`;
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
  // 302 or an HTML page: Cloudflare Access stopped it before the Worker ran.
  if (code === 302 || text.trim().startsWith("<")) throw new Error(`AUTH_FAILED: access (HTTP ${code})`);

  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`Worker answered HTTP ${code} with: ${text.slice(0, 200)}`);
  }
  if (!json.success) {
    // The Worker's own JWT check (worker/src/access.js) answers 403 with a reason.
    if (json.error === "Unauthorized") throw new Error(`AUTH_FAILED: worker: ${json.reason || "no reason given"}`);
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

/** Freezes or unfreezes one account (t_users.dibekukan only). */
function setAccountFrozen_(email, frozen) {
  return fetchWorker("/freeze", { email: email, dibekukan: !!frozen });
}

/** Triggers stale PENDING payment reconciliation via the Worker. */
function triggerPendingReconcile_(mode) {
  return fetchWorker("/reconcile", { mode: mode || "reconcile_only" });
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

// ---- Support (worker/src/routes/support.js). Callers log every run in Log Perubahan.
function supportIntake_(ticket) {
  return fetchWorker("/support/intake", ticket);
}
function supportCompensate_(payload) {
  return fetchWorker("/support/compensate", payload);
}

// ---- Deleting questions / pakets (worker/src/routes/content.js): only while no
// tryout history uses them.
function usedInHistory_(table, ids) {
  return fetchWorker("/usage", { table: table, ids: ids }).result.used || [];
}
function deleteUnusedFromApp_(table, ids) {
  return fetchWorker("/delete-unused", { table: table, ids: ids }).result;
}

/** Exports pseudonymized raw analytics datasets (users, transactions, tryouts, feedback). */
function exportAnalytics_(payload) {
  return fetchWorker("/analytics/export", payload || {});
}
