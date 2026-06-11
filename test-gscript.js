const fs = require('fs');
const vm = require('vm');

console.log('Setting up mocked environment for Google Apps Script testing...');

// --- 1. Mock Google Apps Script Global Services ---

const mockProperties = {};
const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (key) => mockProperties[key],
    setProperties: (props) => {
      Object.assign(mockProperties, props);
    }
  })
};

const mockSheetData = [
  ['id', 'name'],
  [1, 'Alice'],
  [2, 'Bob']
];
const mockSheet = {
  clear: () => {},
  appendRow: () => {},
  getRange: () => ({
    setValues: () => {}
  }),
  getDataRange: () => ({
    getValues: () => mockSheetData
  })
};
const SpreadsheetApp = {
  getActiveSpreadsheet: () => ({
    getActiveSheet: () => mockSheet
  }),
  getUi: () => ({
    createMenu: () => ({
      addItem: () => ({
        addToUi: () => {}
      })
    }),
    showSidebar: () => {}
  })
};

let fetchUrl = '';
let fetchOptions = {};
const UrlFetchApp = {
  fetch: (url, options) => {
    fetchUrl = url;
    fetchOptions = options;
    return {
      getContentText: () => JSON.stringify({ success: true, result: [{ col1: 'val1' }] })
    };
  }
};

const HtmlService = {
  createHtmlOutputFromFile: () => ({
    setTitle: () => ({
      setWidth: () => {}
    })
  })
};

const Logger = {
  log: (msg) => {
    // console.log('[Logger]', msg);
  }
};

// --- 2. Load GScript Files into Context ---

const context = {
  PropertiesService,
  SpreadsheetApp,
  UrlFetchApp,
  HtmlService,
  Logger,
  JSON,
  Object,
  Error
};
vm.createContext(context);

const uiCode = fs.readFileSync('./gscript/ui.js', 'utf8');
const apiCode = fs.readFileSync('./gscript/api.js', 'utf8');
const sheetsCode = fs.readFileSync('./gscript/sheets.js', 'utf8');

vm.runInContext(uiCode, context);
vm.runInContext(apiCode, context);
vm.runInContext(sheetsCode, context);

// --- 3. Execute Tests ---

function runTests() {
  try {
    console.log("1. Test setupCredentials()");
    context.setupCredentials();
    if (mockProperties['WORKER_URL'] !== 'https://your-worker.workers.dev') throw new Error("setupCredentials failed");
    console.log("   Success.");

    console.log("2. Test uiSetupCredentials()");
    context.uiSetupCredentials('https://new-worker.workers.dev/', 'new-token');
    if (mockProperties['WORKER_URL'] !== 'https://new-worker.workers.dev' || mockProperties['TOKEN_KEY'] !== 'new-token') {
      throw new Error("uiSetupCredentials failed");
    }
    console.log("   Success.");

    console.log("3. Test queryD1()");
    const result = context.queryD1('SELECT * FROM test');
    if (!result.results || result.results[0].col1 !== 'val1') throw new Error("queryD1 failed to return results");
    if (fetchUrl !== 'https://new-worker.workers.dev/query') throw new Error("queryD1 used wrong URL");
    if (fetchOptions.headers['Cookie'] !== 'CF_Authorization=new-token') throw new Error("queryD1 used wrong Cookie header");
    console.log("   Success.");

    console.log("4. Test readFromD1ToSheet()");
    context.readFromD1ToSheet('test_table');
    console.log("   Success.");

    console.log("5. Test writeFromSheetToD1()");
    const writeResult = context.writeFromSheetToD1('test_table');
    if (writeResult !== 'Exported 2/2 rows') throw new Error("writeFromSheetToD1 failed");
    console.log("   Success.");

    console.log("\nAll GScript local tests passed successfully!");
  } catch (e) {
    console.error("\nGScript Test failed: ", e);
    process.exit(1);
  }
}

runTests();
