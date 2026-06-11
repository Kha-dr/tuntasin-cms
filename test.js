const fs = require('fs');

console.log('Setting up mocked environment for Worker testing...');

// Read the refactored worker modules and wrap them as CommonJS modules for testing
const indexCode = fs.readFileSync('./worker/src/index.js', 'utf8')
  .replace(/export default \{/, 'module.exports = {')
  .replace(/import \{ handleLogin \} from '\.\/routes\/login\.js';/, 'const { handleLogin } = require("./routes/login.test.js");')
  .replace(/import \{ handleImport \} from '\.\/routes\/import\.js';/, 'const { handleImport } = require("./routes/import.test.js");')
  .replace(/import \{ handleExport \} from '\.\/routes\/export\.js';/, 'const { handleExport } = require("./routes/export.test.js");');

const loginCode = fs.readFileSync('./worker/src/routes/login.js', 'utf8')
  .replace(/export async function handleLogin/, 'module.exports.handleLogin = async function handleLogin');

const importCode = fs.readFileSync('./worker/src/routes/import.js', 'utf8')
  .replace(/export async function handleImport/, 'module.exports.handleImport = async function handleImport');

const exportCode = fs.readFileSync('./worker/src/routes/export.js', 'utf8')
  .replace(/export async function handleExport/, 'module.exports.handleExport = async function handleExport');

// Write out the temporary test versions
fs.writeFileSync('./worker/src/index.test.js', indexCode);
fs.writeFileSync('./worker/src/routes/login.test.js', loginCode);
fs.writeFileSync('./worker/src/routes/import.test.js', importCode);
fs.writeFileSync('./worker/src/routes/export.test.js', exportCode);

const worker = require('./worker/src/index.test.js');

class MockDB {
  prepare(sql) {
    const mockResult = {
      all: async () => {
        return { results: [{ id: 1, val: 'hello local test' }] };
      }
    };
    return {
      ...mockResult,
      bind: (...params) => mockResult
    };
  }
}

async function runTests() {
  const env = { DB: new MockDB() };
  const ctx = {};

  function createRequest(method, path, body = null, headers = {}) {
    return {
      method,
      url: 'http://localhost' + path,
      json: async () => body,
      headers: {
        get: (h) => headers[h]
      }
    };
  }

  try {
    console.log("1. Test GET /login WITHOUT cookie");
    let res = await worker.fetch(createRequest('GET', '/login'), env, ctx);
    let text = await res.text();
    if (res.status !== 401 || !text.includes('cookie not found')) {
      throw new Error("Failed missing cookie test");
    }
    console.log("   Success.");

    console.log("2. Test GET /login WITH cookie");
    res = await worker.fetch(createRequest('GET', '/login', null, { 'Cookie': 'CF_Authorization=local-jwt-token; other=1' }), env, ctx);
    text = await res.text();
    if (res.status !== 200 || !text.includes('local-jwt-token')) {
      throw new Error("Failed valid cookie extraction test");
    }
    console.log("   Success.");

    console.log("3. Test POST /export");
    res = await worker.fetch(createRequest('POST', '/export', { table: 't_bank_soal' }), env, ctx);
    const data = await res.json();
    if (!data.success || data.result[0].val !== 'hello local test') {
      throw new Error("Failed POST /export: " + JSON.stringify(data));
    }
    console.log("   Success.");

    console.log("\nAll local tests passed successfully!");
  } finally {
    // Clean up temporary test files
    try { fs.unlinkSync('./worker/src/index.test.js'); } catch(e){}
    try { fs.unlinkSync('./worker/src/routes/login.test.js'); } catch(e){}
    try { fs.unlinkSync('./worker/src/routes/import.test.js'); } catch(e){}
    try { fs.unlinkSync('./worker/src/routes/export.test.js'); } catch(e){}
  }
}

runTests().catch(e => {
  console.error("Test failed: ", e);

  // Attempt cleanup on failure
  try { fs.unlinkSync('./worker/src/index.test.js'); } catch(err){}
  try { fs.unlinkSync('./worker/src/routes/login.test.js'); } catch(err){}
  try { fs.unlinkSync('./worker/src/routes/query.test.js'); } catch(err){}

  process.exit(1);
});
