const fs = require('fs');
const vm = require('vm');

console.log('Setting up mocked environment for Google Apps Script testing...');

// --- 1. Mock Google Apps Script Global Services ---

const mockProperties = {};
const PropertiesService = {
  getScriptProperties: () => ({
    getProperty: (key) => mockProperties[key],
    getProperties: () => mockProperties,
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
    getActiveSheet: () => mockSheet,
    getSheetByName: () => mockSheet,
    insertSheet: () => mockSheet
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
    console.log("1. Test onOpen() setup");
    context.onOpen();
    if (mockProperties['WORKER_URL'] !== 'https://your-worker.workers.dev') throw new Error("onOpen failed to set WORKER_URL");
    console.log("   Success.");

    console.log("2. Test SetupCredentials()");
    context.SetupCredentials('https://new-worker.workers.dev/', 'new-token');
    if (mockProperties['WORKER_URL'] !== 'https://new-worker.workers.dev' || mockProperties['TOKEN_KEY'] !== 'new-token') {
      throw new Error("SetupCredentials failed: " + mockProperties['WORKER_URL']);
    }
    console.log("   Success.");

    console.log("3. Test getWorkerUrl()");
    const creds = context.getWorkerUrl();
    if (creds.workerUrl !== 'https://new-worker.workers.dev' || creds.hasToken !== true) {
      throw new Error("getWorkerUrl failed");
    }
    console.log("   Success.");

    console.log("4. Test importFromD1() - Mocked via fetchWorker");
    const result = context.importFromD1('t_bank_soal');
    if (!result.result || result.result[0].col1 !== 'val1') throw new Error("importFromD1 failed to return results");
    if (fetchUrl !== 'https://new-worker.workers.dev/export') throw new Error("importFromD1 used wrong URL: " + fetchUrl);
    if (fetchOptions.headers['Cookie'] !== 'CF_Authorization=new-token') throw new Error("importFromD1 used wrong Cookie header");
    console.log("   Success.");

    console.log("4. Test readFromD1ToSheet()");
    context.readFromD1ToSheet('t_bank_soal');
    console.log("   Success.");

    console.log("5. Test writeFromSheetToD1()");
    const writeResult = context.writeFromSheetToD1('t_bank_soal', 'replace');
    if (writeResult !== 'Exported to t_bank_soal (replace)') throw new Error("writeFromSheetToD1 failed: " + writeResult);
    console.log("   Success.");

    console.log("\nAll GScript local tests passed successfully!");
  } catch (e) {
    console.error("\nGScript Test failed: ", e);
    process.exit(1);
  }
}

runTests();
