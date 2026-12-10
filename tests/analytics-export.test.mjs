import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import worker from '../worker/src/index.js';
import { handleAnalyticsExport, MAX_LIMIT } from '../worker/src/routes/analytics.js';

const execFileAsync = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHEET_CLI = resolve(ROOT, 'cli', 'sheet.mjs');

const SCHEMA = `
CREATE TABLE t_users (
  email TEXT PRIMARY KEY,
  nama TEXT,
  sisa_kuota INTEGER DEFAULT 0,
  batas_waktu TEXT,
  token_sesi TEXT,
  kode_referral TEXT UNIQUE,
  referral_rewarded INTEGER DEFAULT 0,
  pdp_accepted_at TEXT,
  dibekukan BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE t_user_perangkat (
  email TEXT NOT NULL,
  device_id TEXT NOT NULL,
  label TEXT,
  dibuat TEXT NOT NULL,
  terakhir TEXT NOT NULL,
  PRIMARY KEY (email, device_id)
);
CREATE TABLE t_user_sesi (
  token TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  dibuat TEXT NOT NULL,
  terakhir TEXT NOT NULL
);
CREATE TABLE t_log_transaksi (
  order_id TEXT PRIMARY KEY,
  email TEXT,
  paket TEXT,
  nominal INTEGER,
  kode_promo TEXT,
  status TEXT,
  reference TEXT,
  data_payment TEXT,
  data_callback TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME
);
CREATE TABLE t_riwayat_tryout (
  id_sesi TEXT PRIMARY KEY,
  timestamp TEXT,
  timestamp_mulai TEXT,
  timestamp_selesai TEXT,
  id_jenis TEXT,
  status_tryout TEXT,
  email TEXT,
  parent_session_id TEXT,
  data_skor TEXT,
  daftar_soal TEXT,
  data_jawaban TEXT,
  device_id TEXT,
  kuota_terpakai INTEGER NOT NULL DEFAULT 0,
  auto_closed INTEGER DEFAULT 0,
  review_opened_at TEXT
);
CREATE TABLE t_feedback_soal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  id_sesi TEXT,
  id_soal INTEGER,
  email TEXT,
  feedback TEXT,
  timestamp TEXT,
  UNIQUE(id_sesi, id_soal, email)
);
`;

function mockD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const stmt = (sql, params = []) => ({
    bind: (...args) => stmt(sql, args),
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
    run: async () => {
      const info = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { changes: Number(info.changes) } };
    },
  });
  return {
    sqlite,
    binding: {
      prepare: (sql) => stmt(sql),
    },
  };
}

function seedAnalyticsDb(sqlite) {
  sqlite.exec(`
    INSERT INTO t_users (email, nama, sisa_kuota, batas_waktu, token_sesi, kode_referral, referral_rewarded, pdp_accepted_at, dibekukan)
    VALUES
      ('alice@example.com', 'Alice Rahma', 5, '2027-01-01T00:00:00Z', 'secret-token-alice', 'REF-ALICE', 2, '2026-11-01T00:00:00Z', 0),
      ('guest_ab12cd34@guest.tuntasin.local', 'Tanpa Akun', 1, NULL, 'secret-token-guest', NULL, 0, NULL, 1);

    INSERT INTO t_user_perangkat (email, device_id, label, dibuat, terakhir)
    VALUES
      ('alice@example.com', 'dev-alice-1', 'Chrome', '2026-11-02T01:00:00Z', '2026-12-05T01:00:00Z'),
      ('alice@example.com', 'dev-alice-2', 'Android', '2026-11-03T01:00:00Z', '2026-12-06T01:00:00Z');

    INSERT INTO t_user_sesi (token, email, dibuat, terakhir)
    VALUES
      ('sesi-tok-1', 'alice@example.com', '2026-11-01T08:00:00Z', '2026-12-08T09:00:00Z'),
      ('sesi-tok-2', 'guest_ab12cd34@guest.tuntasin.local', '2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z');

    INSERT INTO t_log_transaksi (order_id, email, paket, nominal, kode_promo, status, reference, data_payment, data_callback, created_at, updated_at)
    VALUES
      ('ORD-OLD', 'alice@example.com', 'paket_intensif', 35000, NULL, 'SUCCESS', 'DUITKU-REF-OLD', '{"harga_normal":35000,"vaNumber":"9999"}', '{"merchantOrderId":"ORD-OLD","secret":"cb1"}', '2026-10-01T10:00:00Z', '2026-10-01T10:05:00Z'),
      ('ORD-1', 'ALICE@example.com ', 'paket_intensif', 28000, 'DISKON20', 'SUCCESS', 'DUITKU-REF-1', '{"harga_normal":35000,"vaNumber":"1234"}', '{"merchantOrderId":"ORD-1","secret":"cb2"}', '2026-12-01T10:00:00Z', '2026-12-01T10:02:00Z'),
      ('ORD-2', 'guest_ab12cd34@guest.tuntasin.local', 'paket_eceran', 10000, NULL, 'PENDING', 'DUITKU-REF-2', 'not-json', NULL, '2026-12-05T12:00:00Z', NULL),
      ('ORD-3', 'alice@example.com', 'paket_intensif', 35000, NULL, 'EXPIRED', 'DUITKU-REF-3', '{"harga_normal":35000}', NULL, '2026-12-09T15:00:00Z', '2026-12-09T16:00:00Z');

    INSERT INTO t_riwayat_tryout (id_sesi, timestamp, timestamp_mulai, timestamp_selesai, id_jenis, status_tryout, email, parent_session_id, data_skor, daftar_soal, data_jawaban, device_id, kuota_terpakai, auto_closed, review_opened_at)
    VALUES
      ('SES-OLD', '2026-10-15T08:00:00Z', '2026-10-15T08:01:00Z', '2026-10-15T09:00:00Z', 'skd_mini', 'Selesai', 'alice@example.com', NULL, '{"total":90}', '[1,2]', '["A","B"]', 'dev-alice-1', 1, 0, NULL),
      ('SES-1', '2026-12-02T08:00:00Z', '2026-12-02T08:01:00Z', '2026-12-02T09:00:00Z', 'skd_mini', 'Selesai', 'alice@example.com', NULL, '{"total":100,"twk":35}', '[1,2]', '["A","B"]', 'dev-alice-1', 1, 0, '2026-12-02T09:10:00Z'),
      ('SES-2', '2026-12-06T08:00:00Z', '2026-12-06T08:05:00Z', '2026-12-06T09:05:00Z', 'skd_mini', 'Selesai', 'guest_ab12cd34@guest.tuntasin.local', 'SES-1', '{"total":60}', '[1]', '["C"]', 'dev-guest-9', 1, 1, NULL);

    INSERT INTO t_feedback_soal (id_sesi, id_soal, email, feedback, timestamp)
    VALUES
      ('SES-OLD', 1, 'alice@example.com', 'Old feedback', '2026-10-15T09:30:00Z'),
      ('SES-1', 2, 'alice@example.com', 'Typo di opsi B', '2026-12-02T09:30:00Z'),
      ('SES-2', 1, 'guest_ab12cd34@guest.tuntasin.local', 'Pembahasan kurang jelas', '2026-12-06T09:30:00Z');
  `);
}

async function callAnalytics(env, body, nowMs = Date.parse('2026-12-10T00:00:00Z')) {
  const req = new Request('https://w.example/analytics/export', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? '' : JSON.stringify(body),
  });
  const res = await handleAnalyticsExport(req, env, { nowMs });
  return { status: res.status, json: await res.json() };
}

describe('POST /analytics/export', () => {
  const cleanups = [];
  afterEach(async () => {
    while (cleanups.length) {
      await cleanups.pop()();
    }
  });

  it('requires Access JWT in worker.fetch', async () => {
    const res = await worker.fetch(
      new Request('https://w.example/analytics/export', { method: 'POST', body: '{}' }),
      { ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com', ACCESS_AUD: 'aud' },
    );
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'Unauthorized');
  });

  it('returns all 4 datasets with consistent 12-char user_key across tables and zero PII leakage', async () => {
    const db = mockD1();
    seedAnalyticsDb(db.sqlite);
    const env = { DB: db.binding, ANALYTICS_SALT: 'unit-test-salt' };

    const { status, json } = await callAnalytics(env, {});
    assert.equal(status, 200);
    assert.equal(json.success, true);
    assert.deepEqual(Object.keys(json.datasets).sort(), ['feedback', 'transactions', 'tryouts', 'users']);

    // Users dataset shape & aggregations
    const users = json.datasets.users;
    assert.equal(users.length, 2);
    const guestUser = users.find((u) => u.is_guest === 1);
    const aliceUser = users.find((u) => u.is_guest === 0);
    assert.ok(aliceUser && guestUser);
    assert.match(aliceUser.user_key, /^[0-9a-f]{12}$/);
    assert.match(guestUser.user_key, /^[0-9a-f]{12}$/);
    assert.notEqual(aliceUser.user_key, guestUser.user_key);

    assert.deepEqual(Object.keys(aliceUser).sort(), [
      'batas_waktu',
      'device_count',
      'dibekukan',
      'first_seen',
      'has_referral_code',
      'is_guest',
      'last_seen',
      'pdp_accepted_at',
      'referral_rewarded',
      'sisa_kuota',
      'user_key',
    ]);
    assert.equal(aliceUser.sisa_kuota, 5);
    assert.equal(aliceUser.has_referral_code, 1);
    assert.equal(aliceUser.referral_rewarded, 2);
    assert.equal(aliceUser.dibekukan, 0);
    assert.equal(aliceUser.device_count, 2);
    assert.equal(aliceUser.first_seen, '2026-10-15T08:00:00Z');
    assert.equal(aliceUser.last_seen, '2026-12-08T09:00:00Z');

    assert.equal(guestUser.has_referral_code, 0);
    assert.equal(guestUser.dibekukan, 1);
    assert.equal(guestUser.device_count, 0);

    // Transactions: default 30-day window excludes ORD-OLD (2026-10-01)
    const tx = json.datasets.transactions;
    assert.equal(tx.length, 3);
    const ord1 = tx.find((t) => t.order_id === 'ORD-1');
    const ord2 = tx.find((t) => t.order_id === 'ORD-2');
    assert.ok(ord1 && ord2);
    // Mixed-case & whitespace email ('ALICE@example.com ') resolves to exact same user_key
    assert.equal(ord1.user_key, aliceUser.user_key);
    assert.equal(ord2.user_key, guestUser.user_key);
    assert.equal(ord1.harga_normal, 35000);
    assert.equal(ord2.harga_normal, null); // 'not-json' handled safely
    assert.deepEqual(Object.keys(ord1).sort(), [
      'created_at',
      'harga_normal',
      'kode_promo',
      'nominal',
      'order_id',
      'paket',
      'status',
      'updated_at',
      'user_key',
    ]);

    // Tryouts: default window excludes SES-OLD; includes data_skor parsed, omits answers
    const tryouts = json.datasets.tryouts;
    assert.equal(tryouts.length, 2);
    const ses1 = tryouts.find((t) => t.id_sesi === 'SES-1');
    assert.equal(ses1.user_key, aliceUser.user_key);
    assert.deepEqual(ses1.data_skor, { total: 100, twk: 35 });
    assert.equal('daftar_soal' in ses1, false);
    assert.equal('data_jawaban' in ses1, false);

    // Feedback: default window excludes old feedback; user_key matches
    const feedback = json.datasets.feedback;
    assert.equal(feedback.length, 2);
    const fb1 = feedback.find((f) => f.id_sesi === 'SES-1');
    assert.equal(fb1.user_key, aliceUser.user_key);
    assert.deepEqual(Object.keys(fb1).sort(), ['feedback', 'id', 'id_sesi', 'id_soal', 'timestamp', 'user_key']);

    // Zero PII leakage across entire serialized response
    const serialized = JSON.stringify(json);
    for (const forbiddenKey of ['"email"', '"nama"', '"token_sesi"', '"token"', '"kode_referral"', '"reference"', '"data_payment"', '"data_callback"', '"device_id"', '"daftar_soal"', '"data_jawaban"']) {
      assert.equal(serialized.includes(forbiddenKey), false, `Forbidden key leaked: ${forbiddenKey}`);
    }
    for (const forbiddenValue of [
      'alice@example.com',
      'ALICE@example.com',
      'guest_ab12cd34@guest.tuntasin.local',
      'Alice Rahma',
      'Tanpa Akun',
      'secret-token-alice',
      'secret-token-guest',
      'sesi-tok-1',
      'REF-ALICE',
      'DUITKU-REF-1',
      'dev-alice-1',
      'dev-guest-9',
      'vaNumber',
      'merchantOrderId',
    ]) {
      assert.equal(serialized.includes(forbiddenValue), false, `PII value leaked: ${forbiddenValue}`);
    }
  });

  it('includes daftar_soal and data_jawaban only when includeAnswers is true', async () => {
    const db = mockD1();
    seedAnalyticsDb(db.sqlite);
    const env = { DB: db.binding };

    const withAnswers = await callAnalytics(env, { datasets: ['tryouts'], includeAnswers: true });
    assert.equal(withAnswers.status, 200);
    const ses1 = withAnswers.json.datasets.tryouts.find((t) => t.id_sesi === 'SES-1');
    assert.deepEqual(ses1.daftar_soal, [1, 2]);
    assert.deepEqual(ses1.data_jawaban, ['A', 'B']);
  });

  it('rejects invalid dataset names and invalid parameters with HTTP 400', async () => {
    const db = mockD1();
    const env = { DB: db.binding };

    const badDataset = await callAnalytics(env, { datasets: ['users', 't_users'] });
    assert.equal(badDataset.status, 400);
    assert.equal(badDataset.json.success, false);

    const emptyDatasets = await callAnalytics(env, { datasets: [] });
    assert.equal(emptyDatasets.status, 400);

    const badDate = await callAnalytics(env, { since: '2026-02-30' });
    assert.equal(badDate.status, 400);

    const badAnswers = await callAnalytics(env, { includeAnswers: 'yes' });
    assert.equal(badAnswers.status, 400);
  });

  it('applies inclusive since/until date range filtering and clamps limit to MAX_LIMIT', async () => {
    const db = mockD1();
    seedAnalyticsDb(db.sqlite);
    const env = { DB: db.binding };

    // Range covering only 2026-12-01..2026-12-05
    const ranged = await callAnalytics(env, {
      datasets: ['transactions', 'tryouts', 'feedback'],
      since: '2026-12-01',
      until: '2026-12-05',
    });
    assert.equal(ranged.status, 200);
    assert.deepEqual(
      ranged.json.datasets.transactions.map((t) => t.order_id).sort(),
      ['ORD-1', 'ORD-2'],
    );
    assert.deepEqual(
      ranged.json.datasets.tryouts.map((t) => t.id_sesi),
      ['SES-1'],
    );
    assert.deepEqual(
      ranged.json.datasets.feedback.map((f) => f.id_sesi),
      ['SES-1'],
    );

    // Small limit caps returned rows
    const smallLimit = await callAnalytics(env, {
      datasets: ['transactions'],
      since: '2026-01-01',
      limit: 2,
    });
    assert.equal(smallLimit.status, 200);
    assert.equal(smallLimit.json.datasets.transactions.length, 2);
    assert.equal(smallLimit.json.params.limit, 2);

    // Oversized limit clamps to MAX_LIMIT (10000)
    const clampedHigh = await callAnalytics(env, {
      datasets: ['users'],
      limit: 999999,
    });
    assert.equal(clampedHigh.status, 200);
    assert.equal(clampedHigh.json.params.limit, MAX_LIMIT);
  });

  it('CLI sheet:analytics forwards flags and saves latest.json + per-dataset files', async () => {
    const db = mockD1();
    seedAnalyticsDb(db.sqlite);
    const env = { DB: db.binding, ANALYTICS_SALT: 'cli-salt' };

    const receivedBodies = [];
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      receivedBodies.push(body);

      const workerRes = await handleAnalyticsExport(
        new Request('https://w.example/analytics/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            datasets: body.datasets,
            since: body.since,
            until: body.until,
            limit: body.limit,
            includeAnswers: body.includeAnswers,
          }),
        }),
        env,
        { nowMs: Date.parse('2026-12-10T00:00:00Z') },
      );
      const data = await workerRes.json();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: data.success, ...data }));
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    const outDir = mkdtempSync(resolve(tmpdir(), 'cms-analytics-cli-'));
    cleanups.push(async () => {
      await new Promise((r) => server.close(r));
      rmSync(outDir, { recursive: true, force: true });
    });

    const { stdout } = await execFileAsync(
      process.execPath,
      [
        SHEET_CLI,
        'analytics',
        '--since', '2026-12-01',
        '--until', '2026-12-09',
        '--datasets', 'users,transactions,tryouts,feedback',
        '--include-answers',
        '--limit', '50',
      ],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          SHEET_WEBHOOK_URL: `http://127.0.0.1:${port}/exec`,
          SHEET_WEBHOOK_TOKEN: 'test-token-123456789012345678901234',
          CMS_ANALYTICS_DIR: outDir,
        },
      },
    );

    assert.equal(receivedBodies.length, 1);
    assert.equal(receivedBodies[0].action, 'analytics');
    assert.equal(receivedBodies[0].since, '2026-12-01');
    assert.equal(receivedBodies[0].until, '2026-12-09');
    assert.deepEqual(receivedBodies[0].datasets, ['users', 'transactions', 'tryouts', 'feedback']);
    assert.equal(receivedBodies[0].includeAnswers, true);
    assert.equal(receivedBodies[0].limit, 50);

    assert.ok(stdout.includes('latest.json'), stdout);
    assert.ok(existsSync(resolve(outDir, 'latest.json')));
    for (const name of ['users', 'transactions', 'tryouts', 'feedback']) {
      const file = resolve(outDir, `${name}.json`);
      assert.ok(existsSync(file), `Missing ${name}.json`);
      const rows = JSON.parse(readFileSync(file, 'utf8'));
      assert.ok(Array.isArray(rows) && rows.length > 0);
    }

    const latest = JSON.parse(readFileSync(resolve(outDir, 'latest.json'), 'utf8'));
    assert.equal(latest.datasets.tryouts[0].daftar_soal !== undefined, true);
  });
});
