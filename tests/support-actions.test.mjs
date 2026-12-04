import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import worker, { DAILY_CRON, MONTHLY_CRON } from '../worker/src/index.js';
import { handleSupport } from '../worker/src/routes/support.js';
import { parseTicketEmail, handleInboundEmail } from '../worker/src/email/inbound.js';
import { buildDailyDigest } from '../worker/src/cron/digest.js';
import { handleContent } from '../worker/src/routes/content.js';
import { handleImport } from '../worker/src/routes/import.js';
import { sendAdminEmail, adminEmails } from '../worker/src/lib/adminMailer.js';

// Only the tables these routes touch, as in ../schema.sql.
const SCHEMA = `
CREATE TABLE t_users (email TEXT PRIMARY KEY, nama TEXT, sisa_kuota INTEGER DEFAULT 0, batas_waktu TEXT, token_sesi TEXT,
  kode_referral TEXT UNIQUE, referral_rewarded INTEGER DEFAULT 0, pdp_accepted_at TEXT, dibekukan BOOLEAN NOT NULL DEFAULT FALSE);
CREATE TABLE t_log_transaksi (order_id TEXT PRIMARY KEY, email TEXT, paket TEXT, nominal INTEGER, kode_promo TEXT, status TEXT,
  reference TEXT, data_payment TEXT, data_callback TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME);
CREATE TABLE t_riwayat_tryout (id_sesi TEXT PRIMARY KEY, timestamp TEXT, timestamp_mulai TEXT, timestamp_selesai TEXT, id_jenis TEXT,
  status_tryout TEXT, email TEXT, parent_session_id TEXT, data_skor TEXT, daftar_soal TEXT, data_jawaban TEXT, device_id TEXT);
CREATE TABLE t_user_perangkat (email TEXT NOT NULL, device_id TEXT NOT NULL, label TEXT, dibuat TEXT NOT NULL, terakhir TEXT NOT NULL,
  PRIMARY KEY (email, device_id));
CREATE TABLE t_feedback_soal (id INTEGER PRIMARY KEY AUTOINCREMENT, id_sesi TEXT, id_soal INTEGER, email TEXT, feedback TEXT, timestamp TEXT,
  UNIQUE(id_sesi, id_soal, email));
CREATE TABLE t_bank_soal (id INTEGER PRIMARY KEY, kategori TEXT);
CREATE TABLE t_blueprint_ujian (id_jenis TEXT PRIMARY KEY, nama_ujian TEXT);
CREATE TABLE t_user_sesi (token TEXT PRIMARY KEY, email TEXT NOT NULL, dibuat TEXT NOT NULL, terakhir TEXT NOT NULL);
CREATE TABLE t_log_perangkat (email TEXT NOT NULL, device_id TEXT NOT NULL, aksi TEXT NOT NULL, hari TEXT NOT NULL, waktu TEXT NOT NULL,
  PRIMARY KEY (email, device_id, aksi, hari));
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
      async batch(list) {
        sqlite.exec('BEGIN');
        try {
          const out = [];
          for (const s of list) out.push(await s.run());
          sqlite.exec('COMMIT');
          return out;
        } catch (e) {
          sqlite.exec('ROLLBACK');
          throw e;
        }
      },
    },
  };
}

function mailbox() {
  const sent = [];
  return { sent, binding: { send: async (m) => sent.push(m) } };
}

const call = (env, path, body) =>
  handleSupport(new Request(`https://w.example${path}`, { method: 'POST', body: JSON.stringify(body) }), env, path).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

describe('Support routes', () => {
  let db, mail, env;
  beforeEach(() => {
    db = mockD1();
    mail = mailbox();
    env = { DB: db.binding, EMAIL: mail.binding, ADMIN_EMAILS: 'a@tuntasin.site, b@tuntasin.site', MAIL_FROM: 'noreply@tuntasin.site' };
    db.sqlite.exec(`
      INSERT INTO t_users (email, sisa_kuota, batas_waktu, dibekukan) VALUES ('u@x.com', 2, NULL, 0), ('t@x.com', 1, '2030-01-01T00:00:00.000Z', 0);
      INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, data_callback, created_at)
        VALUES ('ORD-1', 'u@x.com', 'PKG_TEMPUR', 49000, 'PENDING', '{"resultCode":"01"}', '2026-12-01T10:00:00Z');
      INSERT INTO t_riwayat_tryout (id_sesi, email, id_jenis, status_tryout, timestamp) VALUES ('S1', 'u@x.com', 'SKD', 'Sedang', '2026-12-01T11:00:00Z');
      INSERT INTO t_user_perangkat (email, device_id, dibuat, terakhir) VALUES ('u@x.com', 'd1', 'x', 'x');
      INSERT INTO t_log_perangkat (email, device_id, aksi, hari, waktu) VALUES ('u@x.com', 'd9', 'tolak_mulai', '2026-12-01', '2026-12-01T09:00:00Z');
      INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('secret', 'u@x.com', '2026-12-01T08:00:00Z', '2026-12-01T09:00:00Z');
    `);
  });

  it('worker.fetch refuses /support/* without a valid Access token', async () => {
    const res = await worker.fetch(new Request('https://w.example/support/intake', { method: 'POST', body: '{}' }), {
      ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
      ACCESS_AUD: 'aud',
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'Unauthorized');
  });

  it('/support/intake returns the D1 context card and never sends email', async () => {
    const r = await call(env, '/support/intake', { tag: 'PEMBAYARAN', email: 'U@x.com', orderId: 'ORD-1', errorId: '#ERR_A1B2C3D4', notes: 'Dana terpotong' });
    assert.equal(r.status, 200);
    assert.equal(r.json.result.subject, '[TuntasIn] Pembayaran: u@x.com (ORD-1)');
    assert.match(r.json.result.text, /Sisa kuota\s+: 2 tryout/);
    assert.match(r.json.result.text, /Perangkat\s+: 1 terdaftar/);
    assert.match(r.json.result.text, /Ditolak saat mulai tryout/);
    assert.match(r.json.result.html, /<table/);
    assert.equal(r.json.result.context.deviceList[0].device_id, 'd1');
    assert.equal(r.json.result.context.deviceLog[0].aksi, 'tolak_mulai');
    assert.deepEqual(Object.keys(r.json.result.context.logins[0]).sort(), ['dibuat', 'terakhir']); // no token
    assert.match(r.json.result.text, /Kode error\s+: #ERR_A1B2C3D4/);
    assert.match(r.json.result.text, /> ORD-1 \| PKG_TEMPUR \| Rp49\.000 \| Menunggu bayar/);
    assert.equal(r.json.result.delivery.dryRun, true);
    assert.equal(mail.sent.length, 0);

    assert.equal((await call(env, '/support/intake', { email: 'not-an-email' })).status, 400);
    assert.equal((await call(env, '/support/intake', {})).status, 400);
  });

  it('/support/compensate validates, extends access non-stacking, and is idempotent per order + reason', async () => {
    assert.equal((await call(env, '/support/compensate', { email: 'u@x.com', reason: 'x' })).status, 400);
    assert.equal((await call(env, '/support/compensate', { email: 'u@x.com', addQuota: -1, reason: 'x' })).status, 400);
    assert.equal((await call(env, '/support/compensate', { email: 'u@x.com', addQuota: 1 })).status, 400);
    assert.equal((await call(env, '/support/compensate', { email: 'nobody@x.com', addQuota: 1, reason: 'x' })).status, 404);

    const before = Date.now();
    const ok = await call(env, '/support/compensate', { email: 'u@x.com', addQuota: 1, addDays: 2, reason: 'Transfer ganda', orderId: 'ORD-1' });
    assert.equal(ok.status, 200);
    const u = db.sqlite.prepare("SELECT sisa_kuota, batas_waktu FROM t_users WHERE email = 'u@x.com'").get();
    assert.equal(u.sisa_kuota, 3);
    assert.ok(Date.parse(u.batas_waktu) >= before + 2 * 86_400_000 - 1000);
    const cb = JSON.parse(db.sqlite.prepare("SELECT data_callback FROM t_log_transaksi WHERE order_id = 'ORD-1'").get().data_callback);
    assert.equal(cb.resultCode, '01'); // the payment data stays
    assert.equal(cb.support[0].type, 'kompensasi');

    const again = await call(env, '/support/compensate', { email: 'u@x.com', addQuota: 1, reason: 'transfer ganda ', orderId: 'ORD-1' });
    assert.equal(again.status, 409);
    assert.equal(db.sqlite.prepare("SELECT sisa_kuota FROM t_users WHERE email = 'u@x.com'").get().sisa_kuota, 3);

    // Non-stacking: an end date further away than now + 1 hour is kept as it is.
    await call(env, '/support/compensate', { email: 't@x.com', addHours: 1, reason: 'error' });
    assert.equal(db.sqlite.prepare("SELECT batas_waktu FROM t_users WHERE email = 't@x.com'").get().batas_waktu, '2030-01-01T00:00:00.000Z');
  });

});

describe('Inbound email parser', () => {
  it('reads the app templates and falls back to [UMUM]', () => {
    const pay = parseTicketEmail({
      from: 'User <user@gmail.com>',
      subject: '[PEMBAYARAN] Kendala Order ORD-20261201-991',
      text: 'Order ID: ORD-20261201-991\nEmail Akun: akun@gmail.com\nKendala: Dana QRIS terpotong',
    });
    assert.equal(pay.tag, 'PEMBAYARAN');
    assert.equal(pay.orderId, 'ORD-20261201-991');
    assert.equal(pay.email, 'akun@gmail.com');
    assert.equal(pay.notes, 'Dana QRIS terpotong');

    const move = parseTicketEmail({
      from: 'a@gmail.com',
      subject: '[PINDAH-AKUN] Salah Email / Pindah Akses',
      text: 'Order ID (opsional): ORD-\nEmail Asal (yang ada kuota/pembelian): asal@gmail.com\nEmail Google Tujuan: tujuan@gmail.com\nKeterangan: salah login',
    });
    assert.equal(move.tag, 'UMUM'); // PINDAH-AKUN is no longer a tag; its fields are still read
    assert.equal(move.email, 'asal@gmail.com');
    assert.equal(move.targetEmail, 'tujuan@gmail.com');
    assert.equal(move.orderId, ''); // the empty "ORD-" placeholder is not an order

    const del = parseTicketEmail({ from: 'd@gmail.com', subject: 'Permohonan Penghapusan Akun TuntasIn', text: 'Email Akun yang Dihapus: d@gmail.com' });
    assert.equal(del.tag, 'HAPUS-AKUN');

    const err = parseTicketEmail({ from: 'e@gmail.com', subject: '[ERROR] Kode Referensi A1B2C3D4', text: 'Kode Referensi: #A1B2C3D4\nHalaman: /tryout\nEmail Akun:\nKronologi singkat: macet' });
    assert.equal(err.tag, 'ERROR');
    assert.equal(err.errorId, 'A1B2C3D4');
    assert.equal(err.email, 'e@gmail.com'); // empty field: the sender
    assert.equal(err.pageUrl, '/tryout');

    const free = parseTicketEmail({ from: 'f@gmail.com', subject: 'tolong', text: 'akun saya kenapa' });
    assert.equal(free.tag, 'UMUM');
    assert.equal(free.notes, 'akun saya kenapa');
  });

  it('sends one card with the original to every admin', async () => {
    const db = mockD1();
    const mail = mailbox();
    const forwarded = [];
    const raw = 'From: user@gmail.com\r\nTo: help@tuntasin.site\r\nSubject: [PEMBAYARAN] Kendala Order ORD-9\r\nContent-Type: text/plain\r\n\r\nOrder ID: ORD-9\r\nEmail Akun: user@gmail.com\r\nKendala: belum aktif\r\n';
    const message = { from: 'user@gmail.com', raw: new Blob([raw]).stream(), forward: async (to) => forwarded.push(to) };
    const out = await handleInboundEmail(message, { DB: db.binding, EMAIL: mail.binding, ADMIN_EMAILS: 'a@t.site,b@t.site' });
    assert.deepEqual(forwarded, []); // one email: the card carries the original
    assert.equal(out.subject, '[TuntasIn] Pembayaran: user@gmail.com (ORD-9)');
    assert.equal(mail.sent.length, 2);
    assert.match(out.text, /EMAIL ASLI/);
    assert.match(out.text, /Kendala: belum aktif/);
    const mime = mail.sent[0].raw;
    assert.match(mime, /Reply-To: user@gmail.com/);
    assert.match(mime, /multipart\/mixed/);
    assert.match(mime, /filename="email-asli.eml"/);
  });
  it('routes mail by tag via EMAIL_ROUTES; a missing key uses UMUM', async () => {
    const env = (mail) => ({ DB: mockD1().binding, EMAIL: mail.binding, ADMIN_EMAILS: '["s1@t.site","s2@t.site","sys@t.site"]', EMAIL_ROUTES: { UMUM: [0, 1], ERROR: [2] } });
    const send = async (subject) => {
      const mail = mailbox();
      const forwarded = [];
      const raw = `From: user@gmail.com

Subject: ${subject}

Content-Type: text/plain



halo

`;
      const headers = new Map([['subject', subject]]);
      await handleInboundEmail({ from: 'user@gmail.com', headers, raw: new Blob([raw]).stream(), forward: async (to) => forwarded.push(to) }, env(mail));
      return { forwarded, sent: mail.sent.length };
    };
    assert.deepEqual(await send('[ERROR] Gagal #ERR_ABCD12'), { forwarded: [], sent: 1 });
    assert.deepEqual(await send('Tanya paket'), { forwarded: [], sent: 2 });
  });
  it('forwards partner mail (SENDER_ROUTES) to its route without a ticket card', async () => {
    const mail = mailbox();
    const forwarded = [];
    const raw = 'From: Duitku <support@mail.duitku.com>\r\nSubject: Settlement\r\nContent-Type: text/plain\r\n\r\nhalo\r\n';
    const out = await handleInboundEmail(
      { from: 'bounce@mail.duitku.com', headers: new Map([['subject', 'Settlement']]), raw: new Blob([raw]).stream(), forward: async (to) => forwarded.push(to) },
      { DB: mockD1().binding, EMAIL: mail.binding, ADMIN_EMAILS: '["s@t.site","sys@t.site"]', EMAIL_ROUTES: { UMUM: [0], DUITKU: [1] }, SENDER_ROUTES: { 'duitku.com': 'DUITKU' } },
    );
    assert.deepEqual(out, { partner: 'DUITKU', forwarded: true });
    assert.deepEqual(forwarded, ['sys@t.site']);
    assert.equal(mail.sent.length, 0);
  });
});

describe('Admin mailer and crons', () => {
  it('does nothing without the binding or addresses', async () => {
    assert.deepEqual(await sendAdminEmail({}, { subject: 's', text: 't' }), { sent: 0, failed: 0, skipped: true });
    assert.deepEqual(adminEmails({ ADMIN_EMAILS: 'a@x.com, bad, ,b@y.id' }), ['a@x.com', 'b@y.id']);
  });

  it('builds the daily digest from the last 24 hours', async () => {
    const db = mockD1();
    const now = Date.parse('2026-12-02T00:00:00Z');
    db.sqlite.exec(`
      INSERT INTO t_bank_soal (id, kategori) VALUES (142, 'SKD/EDISI01/TIU/Analitis');
      INSERT INTO t_feedback_soal (id_sesi, id_soal, email, feedback, timestamp) VALUES ('s', 142, 'u@x.com', 'Kunci terbalik', '2026-12-01T12:00:00Z'),
        ('s', 143, 'u@x.com', 'lama', '2026-11-20T12:00:00Z');
      INSERT INTO t_log_transaksi (order_id, status, nominal, created_at, updated_at) VALUES
        ('ORD-A', 'SUCCESS', 49000, '2026-12-01T10:00:00Z', '2026-12-01T10:05:00Z'),
        ('ORD-B', 'PENDING', 49000, '2026-12-01T20:00:00Z', NULL),
        ('ORD-C', 'PENDING', 49000, '2026-12-01T23:30:00Z', NULL);
    `);
    const d = await buildDailyDigest(db.binding, { nowMs: now });
    assert.match(d.subject, /^\[TuntasIn\] Rekap harian 02 Des 2026$/);
    assert.deepEqual(d.counts, { feedback: 1, paid: 1, pending: 1 });
    assert.match(d.text, /#142 \| TIU \/ Analitis \| Kunci terbalik/);
    assert.match(d.text, /ORD-B/);
    assert.doesNotMatch(d.text, /ORD-C/); // pending for less than an hour
  });

  it('scheduled() runs the digest on the daily cron and housekeeping on the monthly cron', async () => {
    const db = mockD1();
    const mail = mailbox();
    const waits = [];
    const env = { DB: db.binding, EMAIL: mail.binding, ADMIN_EMAILS: 'x@t.site,a@t.site', EMAIL_ROUTES: '{"UMUM":[0],"DIGEST":[1]}' };
    const off = [];
    await worker.scheduled({ cron: DAILY_CRON, scheduledTime: Date.now() }, env, { waitUntil: (p) => off.push(p) });
    assert.equal(off.length, 0); // DIGEST_ENABLED not "1": nothing runs
    env.DIGEST_ENABLED = '1';
    await worker.scheduled({ cron: DAILY_CRON, scheduledTime: Date.parse('2026-12-02T00:00:00Z') }, env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    assert.equal(mail.sent.length, 0); // empty day: no email
    db.sqlite.exec("INSERT INTO t_log_transaksi (order_id, status, nominal, created_at) VALUES ('ORD-P', 'PENDING', 1000, '2026-12-01T10:00:00Z')");
    await worker.scheduled({ cron: DAILY_CRON, scheduledTime: Date.parse('2026-12-02T00:00:00Z') }, env, { waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    assert.equal(mail.sent.length, 1);
    assert.match(mail.sent[0].raw, /Subject: \[TuntasIn\] Rekap harian/);

    const monthly = [];
    await worker.scheduled({ cron: MONTHLY_CRON, scheduledTime: Date.now() }, env, { waitUntil: (p) => monthly.push(p.catch(() => 'housekeeping')) });
    assert.equal(monthly.length, 2); // housekeeping + blog image prune (off)
    assert.equal(mail.sent.length, 1); // no digest on the monthly cron
  });
});

describe('Deleting questions and pakets', () => {
  const post = (fn, env, path, body) =>
    fn(new Request(`https://w.example${path}`, { method: 'POST', body: JSON.stringify(body) }), env, path).then(async (r) => ({ status: r.status, json: await r.json() }));

  it('deletes only questions and pakets no tryout used', async () => {
    const db = mockD1();
    db.sqlite.exec(`
      INSERT INTO t_bank_soal (id, kategori) VALUES (1, 'A'), (2, 'A'), (3, 'A');
      INSERT INTO t_blueprint_ujian (id_jenis, nama_ujian) VALUES ('P1', 'Dipakai'), ('P2', 'Belum');
      INSERT INTO t_riwayat_tryout (id_sesi, id_jenis, daftar_soal) VALUES ('S1', 'P1', '[1,3]'), ('S2', 'P1', 'rusak');
    `);
    const env = { DB: db.binding };
    assert.deepEqual((await post(handleContent, env, '/usage', { table: 't_bank_soal', ids: [1, 2, 3] })).json.result.used.sort(), ['1', '3']);

    const del = await post(handleContent, env, '/delete-unused', { table: 't_bank_soal', ids: ['1', '2'] });
    assert.deepEqual(del.json.result, { deleted: ['2'], used: ['1'] });
    assert.deepEqual(db.sqlite.prepare('SELECT id FROM t_bank_soal ORDER BY id').all().map((r) => r.id), [1, 3]);

    const bp = await post(handleContent, env, '/delete-unused', { table: 't_blueprint_ujian', ids: ['P1', 'P2'] });
    assert.deepEqual(bp.json.result, { deleted: ['P2'], used: ['P1'] });
    assert.equal((await post(handleContent, env, '/usage', { table: 't_users', ids: ['x'] })).status, 400);
  });

  it('refuses a Paket Tryout send that would delete a paket used in history', async () => {
    const db = mockD1();
    db.sqlite.exec(`
      INSERT INTO t_blueprint_ujian (id_jenis, nama_ujian) VALUES ('P1', 'Dipakai'), ('P2', 'Belum');
      INSERT INTO t_riwayat_tryout (id_sesi, id_jenis) VALUES ('S1', 'P1');
    `);
    const send = (rows) =>
      handleImport(new Request('https://w.example/import', { method: 'POST', body: JSON.stringify({ action: 'replace', table: 't_blueprint_ujian', headers: ['id_jenis', 'nama_ujian'], rows, isFirstChunk: true }) }), { DB: db.binding });

    const refused = await send([['P2', 'Belum']]);
    assert.equal(refused.status, 409);
    assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM t_blueprint_ujian').get().n, 2);

    const ok = await send([['P1', 'Dipakai']]); // P2 was never used: may go
    assert.equal(ok.status, 200);
    assert.deepEqual(db.sqlite.prepare('SELECT id_jenis FROM t_blueprint_ujian').all().map((r) => r.id_jenis), ['P1']);
  });
});
