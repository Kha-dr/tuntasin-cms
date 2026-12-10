import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { runDailyDigest } from '../worker/src/cron/digest.js';

const SCHEMA = `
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
CREATE TABLE t_feedback_soal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  id_sesi TEXT,
  id_soal INTEGER,
  email TEXT,
  feedback TEXT,
  timestamp TEXT,
  UNIQUE(id_sesi, id_soal, email)
);
CREATE TABLE t_bank_soal (
  id INTEGER PRIMARY KEY,
  kategori TEXT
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
    binding: { prepare: (sql) => stmt(sql) },
  };
}

function mailbox() {
  const sent = [];
  return { sent, binding: { send: async (m) => sent.push(m) } };
}

describe('Daily Digest Auto-Reconciliation', () => {
  const nowMs = Date.parse('2026-12-02T12:00:00Z'); // 19:00 WIB
  let db;
  let mail;
  let env;

  beforeEach(() => {
    db = mockD1();
    mail = mailbox();
    env = {
      DB: db.binding,
      EMAIL: mail.binding,
      ADMIN_EMAILS: 'admin@tuntasin.site',
      MAIL_FROM: 'noreply@tuntasin.site',
    };
  });

  afterEach(() => {
    db.sqlite.close();
  });

  it('skips runPendingReconcile when there are 0 stale PENDING rows (>1h)', async () => {
    // Only a fresh PENDING order (< 1h old) and a SUCCESS order
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at, updated_at) VALUES
        ('ORD-FRESH', 'u1@x.com', 49000, 'PENDING', '2026-12-02T11:30:00Z', NULL),
        ('ORD-PAID', 'u2@x.com', 49000, 'SUCCESS', '2026-12-02T08:00:00Z', '2026-12-02T08:05:00Z');
    `);

    let reconcileCalls = 0;
    const res = await runDailyDigest(env, {
      nowMs,
      reconcileFn: async () => {
        reconcileCalls++;
        throw new Error('Should not be called');
      },
    });

    assert.equal(reconcileCalls, 0);
    assert.equal(res.reconcile, null);
    assert.equal(res.reconcileError, null);
    assert.equal(res.counts.paid, 1);
    assert.equal(res.counts.pending, 0);
    assert.equal(mail.sent.length, 1);
    assert.doesNotMatch(res.text, /Rekonsiliasi otomatis/);
  });

  it('runs reconcileFn before building digest, reflects freshly settled orders, and omits manual prompt when 0 remain pending', async () => {
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at) VALUES
        ('ORD-STALE-1', 'u1@x.com', 49000, 'PENDING', '2026-12-02T09:00:00Z'),
        ('ORD-STALE-2', 'u2@x.com', 99000, 'PENDING', '2026-12-01T08:00:00Z');
    `);

    let reconcileCalls = 0;
    const res = await runDailyDigest(env, {
      nowMs,
      reconcileFn: async (_env, opts) => {
        reconcileCalls++;
        assert.equal(opts.nowMs, nowMs);
        // Simulate Pages reconcile settling ORD-STALE-1 and expiring ORD-STALE-2 in D1
        db.sqlite
          .prepare(`UPDATE t_log_transaksi SET status = 'SUCCESS', updated_at = ? WHERE order_id = 'ORD-STALE-1'`)
          .run(new Date(nowMs).toISOString());
        db.sqlite
          .prepare(`UPDATE t_log_transaksi SET status = 'EXPIRED', updated_at = ? WHERE order_id = 'ORD-STALE-2'`)
          .run(new Date(nowMs).toISOString());
        return {
          ranAt: new Date(nowMs).toISOString(),
          mode: 'reconcile_only',
          reconcile: {
            checked: 2,
            activated: 1,
            expired: 1,
            mismatches: 0,
            stillPending: 0,
            skippedOffline: 0,
            errors: 0,
          },
        };
      },
    });

    assert.equal(reconcileCalls, 1);
    assert.equal(res.counts.paid, 1);
    assert.equal(res.counts.pending, 0);
    assert.equal(mail.sent.length, 1);
    assert.match(res.text, /1 pembayaran berhasil, total Rp49\.000/);
    assert.match(res.text, /Rekonsiliasi otomatis dijalankan: 2 diperiksa, 1 aktif\/lunas, 1 kedaluwarsa\./);
    assert.doesNotMatch(res.text, /CMS → Support → Rekonsiliasi/);
    assert.doesNotMatch(res.text, /ORD-STALE-1/);
    assert.doesNotMatch(res.text, /ORD-STALE-2/);
  });

  it('still sends digest email (not skipped as empty) when reconcile expires all pending orders and nothing else happened', async () => {
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at) VALUES
        ('ORD-EXP-1', 'u1@x.com', 49000, 'PENDING', '2026-12-01T08:00:00Z');
    `);

    const res = await runDailyDigest(env, {
      nowMs,
      reconcileFn: async () => {
        db.sqlite
          .prepare(`UPDATE t_log_transaksi SET status = 'EXPIRED', updated_at = ? WHERE order_id = 'ORD-EXP-1'`)
          .run(new Date(nowMs).toISOString());
        return {
          ranAt: new Date(nowMs).toISOString(),
          mode: 'reconcile_only',
          reconcile: {
            checked: 1,
            activated: 0,
            expired: 1,
            mismatches: 0,
            stillPending: 0,
            skippedOffline: 0,
            errors: 0,
          },
        };
      },
    });

    assert.deepEqual(res.counts, { feedback: 0, paid: 0, pending: 0 });
    assert.equal(res.delivery.skipped, false);
    assert.equal(res.delivery.sent, 1);
    assert.equal(mail.sent.length, 1);
    assert.match(res.text, /Rekonsiliasi otomatis dijalankan: 1 diperiksa, 0 aktif\/lunas, 1 kedaluwarsa\./);
    assert.doesNotMatch(res.text, /CMS → Support → Rekonsiliasi/);
  });

  it('reports remaining pending table and AMOUNT_MISMATCH table when reconcile does not resolve all orders', async () => {
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at) VALUES
        ('ORD-STILL', 'u1@x.com', 49000, 'PENDING', '2026-12-02T09:00:00Z'),
        ('ORD-MIS', 'u2@x.com', 99000, 'PENDING', '2026-12-02T08:00:00Z');
    `);

    const res = await runDailyDigest(env, {
      nowMs,
      reconcileFn: async () => {
        db.sqlite
          .prepare(`UPDATE t_log_transaksi SET status = 'AMOUNT_MISMATCH', updated_at = ? WHERE order_id = 'ORD-MIS'`)
          .run(new Date(nowMs).toISOString());
        return {
          ranAt: new Date(nowMs).toISOString(),
          mode: 'reconcile_only',
          reconcile: {
            checked: 2,
            activated: 0,
            expired: 0,
            mismatches: 1,
            stillPending: 1,
            skippedOffline: 0,
            errors: 0,
          },
        };
      },
    });

    assert.equal(res.counts.pending, 1);
    assert.equal(res.mismatches, 1);
    assert.equal(mail.sent.length, 1);
    assert.match(res.text, /Rekonsiliasi otomatis dijalankan: 2 diperiksa, 0 aktif\/lunas, 0 kedaluwarsa, 1 masih pending, 1 selisih nominal\./);
    assert.match(res.text, /ORD-STILL/);
    assert.match(res.text, /AMOUNT_MISMATCH/);
    assert.match(res.text, /ORD-MIS/);
    assert.match(res.text, /CMS → Support → Rekonsiliasi/);
  });

  it('still sends digest with error notice and pending table when reconcileFn throws', async () => {
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at) VALUES
        ('ORD-ERR-1', 'u1@x.com', 49000, 'PENDING', '2026-12-02T09:00:00Z');
    `);

    const res = await runDailyDigest(env, {
      nowMs,
      reconcileFn: async () => {
        throw new Error('Reconcile Pages gagal (502): Bad Gateway');
      },
    });

    assert.equal(res.reconcile, null);
    assert.equal(res.reconcileError, 'Reconcile Pages gagal (502): Bad Gateway');
    assert.equal(res.counts.pending, 1);
    assert.equal(res.delivery.sent, 1);
    assert.equal(mail.sent.length, 1);
    assert.match(res.text, /Rekonsiliasi otomatis gagal \(Reconcile Pages gagal \(502\): Bad Gateway\)\. Perlu cek manual di CMS → Support → Rekonsiliasi\./);
    assert.match(res.text, /ORD-ERR-1/);
  });

  it('default reconcileFn calls Stage 1 runPendingReconcile via Pages without pruning old EXPIRED rows', async () => {
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, nominal, status, created_at) VALUES
        ('ORD-OLD-EXP', 'old@x.com', 10000, 'EXPIRED', '2026-01-01T00:00:00Z'),
        ('ORD-STALE', 'u1@x.com', 49000, 'PENDING', '2026-12-02T09:00:00Z');
    `);

    let fetchCalls = 0;
    const res = await runDailyDigest(
      {
        ...env,
        PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
        CRON_RECONCILE_SECRET: 'sec-123',
      },
      {
        nowMs,
        fetcher: async (url, init) => {
          fetchCalls++;
          assert.equal(url, 'https://tuntasin.site/api/internal/reconcile-pending');
          assert.equal(init.headers.Authorization, 'Bearer sec-123');
          db.sqlite
            .prepare(`UPDATE t_log_transaksi SET status = 'SUCCESS', updated_at = ? WHERE order_id = 'ORD-STALE'`)
            .run(new Date(nowMs).toISOString());
          return new Response(
            JSON.stringify({
              status: 'success',
              data: { checked: 1, activated: 1, expired: 0, mismatches: 0, stillPending: 0, skippedOffline: 0, errors: 0 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
    );

    assert.equal(fetchCalls, 1);
    assert.equal(res.counts.paid, 1);
    assert.equal(res.counts.pending, 0);
    assert.equal(mail.sent.length, 1);
    // Old EXPIRED transaction must NOT be pruned (Stage 1 only)
    const oldStillThere = db.sqlite.prepare(`SELECT COUNT(*) AS c FROM t_log_transaksi WHERE order_id = 'ORD-OLD-EXP'`).get().c;
    assert.equal(oldStillThere, 1);
  });
});
