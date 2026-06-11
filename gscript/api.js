/**
 * Worker API Credentials Configuration
 * Run setupCredentials() once to store your credentials securely.
 */
function setupCredentials() {
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperties({
    'WORKER_URL': 'https://your-worker.workers.dev',
    'TOKEN_KEY': 'YOUR_TOKEN_KEY_HERE'
  });
}

/**
 * Executes a SQL query against the Cloudflare D1 Worker API.
 *
 * @param {string} sql - The SQL query to execute.
 * @param {Array} params - Array of parameters to bind to the query.
 * @returns {Object} The JSON response result array from the Worker API.
 */
function queryD1(sql, params = []) {
  const scriptProperties = PropertiesService.getScriptProperties();
  const workerUrl = scriptProperties.getProperty('WORKER_URL');
  const tokenKey = scriptProperties.getProperty('TOKEN_KEY');

  if (!workerUrl || !tokenKey) {
    throw new Error('Missing Worker credentials. Please setup the Worker URL and Token Key first.');
  }

  const url = `${workerUrl}/query`;

  const payload = {
    sql: sql,
    params: params
  };

  const options = {
    method: 'post',
    headers: {
      'Cookie': `CF_Authorization=${tokenKey}`,
      'Content-Type': 'application/json'
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  const response = UrlFetchApp.fetch(url, options);
  const jsonResponse = JSON.parse(response.getContentText());

  if (!jsonResponse.success) {
    Logger.log('Worker Query Error: ' + jsonResponse.error);
    throw new Error('Worker Query Failed: ' + jsonResponse.error);
  }

  // The worker now returns { success: true, result: [...] }
  // To keep compatibility with readFromD1ToSheet we'll wrap it similarly
  return { results: jsonResponse.result };
}
