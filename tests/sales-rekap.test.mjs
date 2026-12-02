import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { REKAP_SQL, salesSummary } from '../worker/src/lib/sales.js';

function mockD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE t_log_transaksi (order_id TEXT PRIMARY KEY, email TEXT, paket TEXT, nominal INTEGER, kode_promo TEXT, status TEXT,
      reference TEXT, data_payment TEXT, data_callback TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME);
    CREATE TABLE t_paket_ujian (id_paket TEXT PRIMARY KEY, nama_paket TEXT, harga INTEGER, kuota INTEGER, jangka_waktu_hari INTEGER,
      jangka_waktu_jam INTEGER NOT NULL DEFAULT 0, deskripsi TEXT, featured BOOLEAN NOT NULL DEFAULT FALSE, status_aktif BOOLEAN NOT NULL DEFAULT TRUE);
  `);
  const stmt = (sql, params = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
    first: async () => sqlite.prepare(sql).get(...params) ?? null,
  });
  return { sqlite, binding: { prepare: (sql) => stmt(sql) } };
}

describe('Rekap Penjualan', () => {
  it('groups by WIB day, counts every status, discount and new vs repeat buyers', async () => {
    const db = mockD1();
    db.sqlite.exec(`
      INSERT INTO t_paket_ujian (id_paket, harga) VALUES ('PKG_A', 50000);
      INSERT INTO t_log_transaksi (order_id, email, paket, nominal, kode_promo, status, created_at) VALUES
        -- 18:30 UTC on 30 Nov = 01:30 WIB on 1 Dec
        ('O1', 'a@x.com', 'PKG_A', 40000, 'HEMAT', 'SUCCESS', '2026-11-30T18:30:00Z'),
        ('O2', 'b@x.com', 'PKG_A', 40000, 'HEMAT', 'PENDING', '2026-12-01T02:00:00Z'),
        ('O3', 'c@x.com', 'PKG_A', 40000, 'HEMAT', 'EXPIRED', '2026-12-01T03:00:00Z'),
        ('O4', 'd@x.com', 'PKG_A', 40000, 'HEMAT', 'FAILED', '2026-12-01T04:00:00Z'),
        -- a@x.com buys again: repeat buyer
        ('O5', 'a@x.com', 'PKG_A', 40000, 'HEMAT', 'SUCCESS', '2026-12-01T05:00:00Z'),
        ('O6', 'e@x.com', 'PKG_X', 30000, NULL, 'SUCCESS', '2026-12-01T06:00:00Z');
    `);
    const rows = db.sqlite.prepare(REKAP_SQL).all();
    const a = rows.find((r) => r.paket === 'PKG_A');
    assert.equal(a.hari, '2026-12-01'); // WIB, not 2026-11-30
    assert.equal(rows.filter((r) => r.paket === 'PKG_A').length, 1);
    assert.equal(a.total, 80000);
    assert.equal(a.sukses, 2);
    assert.equal(a.pending, 1);
    assert.equal(a.kedaluwarsa_gagal, 2);
    assert.equal(a.jumlah_order, 5);
    assert.equal(a.konversi, 40);
    assert.equal(a.harga_normal, 50000);
    assert.equal(a.diskon, 20000);
    assert.equal(a.pembeli_baru, 1);
    assert.equal(a.pembeli_ulang, 1);

    const x = rows.find((r) => r.paket === 'PKG_X');
    assert.equal(x.kode_promo, '');
    // PKG_X is not in Harga Paket (deleted): its price comes from a paid no-promo order.
    assert.equal(x.harga_normal, 30000);
    assert.equal(x.diskon, 0);
    assert.equal(x.pembeli_baru, 1);
  });

  it('keeps the discount for a deleted paket and prefers the price saved at purchase', () => {
    const db = mockD1();
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, email, paket, nominal, kode_promo, status, data_payment, created_at) VALUES
        ('D1', 'a@x.com', 'PKG_OLD', 60000, NULL, 'SUCCESS', NULL, '2026-11-01T05:00:00Z'),
        ('D2', 'b@x.com', 'PKG_OLD', 45000, 'HEMAT', 'SUCCESS', NULL, '2026-11-02T05:00:00Z'),
        ('D3', 'c@x.com', 'PKG_OLD', 45000, 'HEMAT', 'SUCCESS', '{"harga_normal":55000}', '2026-11-03T05:00:00Z'),
        ('D4', 'd@x.com', 'PKG_NONE', 10000, 'HEMAT', 'SUCCESS', 'not json', '2026-11-04T05:00:00Z');
    `);
    const rows = db.sqlite.prepare(REKAP_SQL).all();
    const day = (d) => rows.find((r) => r.hari === d);
    assert.equal(day('2026-11-02').diskon, 15000); // 60000 (paid no-promo) - 45000
    assert.equal(day('2026-11-03').harga_normal, 55000); // saved at purchase wins
    assert.equal(day('2026-11-03').diskon, 10000);
    assert.equal(day('2026-11-04').harga_normal, null); // no price anywhere
    assert.equal(day('2026-11-04').diskon, 0);
  });

  it('summarises today, 7 days and this month against the period before', async () => {
    const db = mockD1();
    db.sqlite.exec(`
      INSERT INTO t_log_transaksi (order_id, paket, nominal, kode_promo, status, created_at) VALUES
        ('T1', 'PKG_A', 40000, 'HEMAT', 'SUCCESS', '2026-12-10T03:00:00Z'),
        ('T2', 'PKG_A', 40000, NULL, 'PENDING', '2026-12-10T03:30:00Z'),
        ('Y1', 'PKG_B', 20000, NULL, 'SUCCESS', '2026-12-09T03:00:00Z'),
        ('W1', 'PKG_A', 5000, 'HEMAT', 'SUCCESS', '2026-12-05T03:00:00Z'),
        ('M1', 'PKG_A', 10000, NULL, 'SUCCESS', '2026-11-05T03:00:00Z'),
        ('OLD', 'PKG_A', 10000, NULL, 'PENDING', '2026-11-01T03:00:00Z');
    `);
    const s = await salesSummary(db.binding, { nowMs: Date.parse('2026-12-10T05:00:00Z') });
    assert.deepEqual(s.today.now, { total: 40000, orders: 2, sukses: 1, konversi: 50 });
    assert.equal(s.today.before.total, 20000);
    assert.equal(s.week.now.total, 65000);
    assert.equal(s.month.now.total, 65000);
    assert.equal(s.month.before.total, 10000); // 1 to 10 Nov
    assert.equal(s.topPaket.nama, 'PKG_A');
    assert.equal(s.topPromo.nama, 'HEMAT');
    assert.equal(s.pendingOver1h, 2); // T2 (1.5 h) and OLD
  });
});
