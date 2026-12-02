import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHEET_CLI = resolve(ROOT, "cli", "sheet.mjs");

function makeTestSnapshot({ fixed = 0, extraEasy = false } = {}) {
  const soal = [
    { _row: 2, id: 1, kategori: "TWK/Nasionalisme", kesulitan: 2, status_aktif: 1 },
    { _row: 3, id: 2, kategori: "TWK/Nasionalisme", kesulitan: 4, status_aktif: 1 },
    { _row: 4, id: 3, kategori: "TWK/Nasionalisme", kesulitan: 6, status_aktif: 1 },
    { _row: 5, id: 4, kategori: "TWK/Nasionalisme", kesulitan: 8, status_aktif: 1 },
  ];
  if (extraEasy) {
    soal.push({ _row: 6, id: 5, kategori: "TWK/Nasionalisme", kesulitan: 3, status_aktif: 1 });
  }
  return {
    ok: true,
    pulledAt: "2026-12-01T00:00:00.000Z",
    sheets: {
      t_blueprint_ujian: {
        headers: ["id_jenis", "nama_ujian", "durasi_detik", "rule_komposisi", "status_aktif", "fixed_questions"],
        rows: [
          {
            _row: 2,
            id_jenis: "TO-1",
            nama_ujian: "Tryout 1",
            durasi_detik: 3600,
            rule_komposisi: '[{"kategori":"TWK","jumlah":4,"kesulitan":"50%:<5,50%:5-10"}]',
            status_aktif: 1,
            fixed_questions: fixed,
          },
        ],
      },
      rule_komposisi__t_blueprint_ujian: {
        headers: ["id_jenis", "kategori", "jumlah", "budget_detik", "kesulitan", "skoring"],
        rows: [
          { _row: 2, id_jenis: "TO-1", kategori: "TWK", jumlah: 4, budget_detik: 20, kesulitan: "50%:<5,50%:5-10", skoring: "MUTLAK:5:0" },
        ],
      },
      t_bank_soal: {
        headers: ["id", "kategori", "kesulitan", "status_aktif"],
        rows: soal,
      },
    },
  };
}

async function startMockWebhook(handler) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method, url: req.url, body });
    const out = handler(req, body);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return { server, calls, url: `http://127.0.0.1:${port}/exec` };
}

async function runCli(args, envExtra) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [SHEET_CLI, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...envExtra },
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code ?? 1, stdout: err.stdout || "", stderr: err.stderr || "" };
  }
}

describe("CLI sheet:retire and sheet:export guards", () => {
  const cleanups = [];
  afterEach(async () => {
    while (cleanups.length) {
      const fn = cleanups.pop();
      await fn();
    }
  });

  it("sheet:retire rejects before calling webhook retire when an active section would be empty", async () => {
    const snapshot = makeTestSnapshot({ fixed: 0 });
    const mock = await startMockWebhook((req, body) => {
      if (req.method === "GET") return snapshot;
      return { ok: true, retired: body.ids };
    });
    const dir = mkdtempSync(resolve(tmpdir(), "cms-cli-test-"));
    cleanups.push(async () => {
      await new Promise((r) => mock.server.close(r));
      rmSync(dir, { recursive: true, force: true });
    });

    const res = await runCli(["retire", "1,2,3,4"], {
      SHEET_WEBHOOK_URL: mock.url,
      SHEET_WEBHOOK_TOKEN: "test-token-123456789012345678901234",
      CMS_SNAPSHOT_PATH: resolve(dir, "snapshot.json"),
    });

    assert.notEqual(res.code, 0);
    assert.ok(res.stdout.includes("TO-1") && res.stdout.includes("TWK"), `Expected impacted blueprint & rule in stdout: ${res.stdout}`);
    assert.ok(res.stderr.includes("Penonaktifan dibatalkan"), `Expected fail message in stderr: ${res.stderr}`);
    assert.equal(mock.calls.filter((c) => c.body?.action === "retire").length, 0);
  });

  it("sheet:retire calls webhook retire when active blueprint still satisfies total, bands, and 1:1", async () => {
    const snapshot = makeTestSnapshot({ fixed: 0, extraEasy: true });
    const mock = await startMockWebhook((req, body) => {
      if (req.method === "GET") return snapshot;
      return { ok: true, retired: body.ids };
    });
    const dir = mkdtempSync(resolve(tmpdir(), "cms-cli-test-"));
    cleanups.push(async () => {
      await new Promise((r) => mock.server.close(r));
      rmSync(dir, { recursive: true, force: true });
    });

    const res = await runCli(["retire", "1"], {
      SHEET_WEBHOOK_URL: mock.url,
      SHEET_WEBHOOK_TOKEN: "test-token-123456789012345678901234",
      CMS_SNAPSHOT_PATH: resolve(dir, "snapshot.json"),
    });

    assert.equal(res.code, 0, `Unexpected failure: ${res.stderr}\n${res.stdout}`);
    assert.equal(mock.calls.filter((c) => c.body?.action === "retire").length, 1);
  });

  it("sheet:export blocks before sending when an active section has no active questions", async () => {
    const shortSnapshot = makeTestSnapshot({ fixed: 0 });
    shortSnapshot.sheets.t_bank_soal.rows.forEach((r) => (r.status_aktif = 0)); // section TWK left empty

    const mock = await startMockWebhook((req, body) => {
      if (req.method === "GET") return shortSnapshot;
      return { ok: true, tables: [] };
    });
    const dir = mkdtempSync(resolve(tmpdir(), "cms-cli-test-"));
    cleanups.push(async () => {
      await new Promise((r) => mock.server.close(r));
      rmSync(dir, { recursive: true, force: true });
    });

    const res = await runCli(["export", "t_bank_soal", "--yes"], {
      SHEET_WEBHOOK_URL: mock.url,
      SHEET_WEBHOOK_TOKEN: "test-token-123456789012345678901234",
      CMS_SNAPSHOT_PATH: resolve(dir, "snapshot.json"),
    });

    assert.notEqual(res.code, 0);
    assert.ok(res.stdout.includes("TO-1"), `Expected blueprint details in stdout: ${res.stdout}`);
    assert.equal(mock.calls.filter((c) => c.body?.action === "export").length, 0);
  });

  it("sheet:export --ids=... --yes fails when webhook preview blocks partial export", async () => {
    const healthySnapshot = makeTestSnapshot({ fixed: 0, extraEasy: true });
    const mock = await startMockWebhook((req, body) => {
      if (req.method === "GET") return healthySnapshot;
      if (body?.action === "preview") {
        return {
          ok: true,
          tables: [
            {
              table: "t_bank_soal",
              rows: 1,
              hiddenRows: 0,
              diff: { key: "id", added: 0, changed: 1, unchanged: 0 },
              blocked: "Tidak dapat mengirim sebagian soal (1): Tryout AKTIF TO-1 kekurangan soal.",
            },
          ],
        };
      }
      return { ok: true, tables: [] };
    });
    const dir = mkdtempSync(resolve(tmpdir(), "cms-cli-test-"));
    cleanups.push(async () => {
      await new Promise((r) => mock.server.close(r));
      rmSync(dir, { recursive: true, force: true });
    });

    const res = await runCli(["export", "t_bank_soal", "--ids=1", "--yes"], {
      SHEET_WEBHOOK_URL: mock.url,
      SHEET_WEBHOOK_TOKEN: "test-token-123456789012345678901234",
      CMS_SNAPSHOT_PATH: resolve(dir, "snapshot.json"),
    });

    assert.notEqual(res.code, 0);
    assert.ok(res.stdout.includes("Cannot send"), `Expected blocked message in stdout: ${res.stdout}`);
    assert.equal(mock.calls.filter((c) => c.body?.action === "export").length, 0);
  });
});
