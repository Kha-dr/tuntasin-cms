import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { runMonthlyHousekeeping, runPendingReconcile } from '../worker/src/cron/housekeeping.js';
import { handleReconcile } from '../worker/src/routes/reconcile.js';
import worker from '../worker/src/index.js';

const INLINE_HOUSEKEEPING_SCHEMA = `
CREATE TABLE IF NOT EXISTS t_users (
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
CREATE TABLE IF NOT EXISTS t_user_sesi (
    token TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    dibuat TEXT NOT NULL,
    terakhir TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS t_user_perangkat (
    email TEXT NOT NULL,
    device_id TEXT NOT NULL,
    label TEXT,
    dibuat TEXT NOT NULL,
    terakhir TEXT NOT NULL,
    PRIMARY KEY (email, device_id)
);
CREATE TABLE IF NOT EXISTS t_log_perangkat (
    email TEXT NOT NULL,
    device_id TEXT NOT NULL,
    aksi TEXT NOT NULL,
    hari TEXT NOT NULL,
    waktu TEXT NOT NULL,
    PRIMARY KEY (email, device_id, aksi, hari)
);
CREATE TABLE IF NOT EXISTS t_riwayat_tryout (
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
    device_id TEXT
);
CREATE TABLE IF NOT EXISTS t_feedback_soal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_sesi TEXT,
    id_soal INTEGER,
    email TEXT,
    feedback TEXT,
    timestamp TEXT,
    UNIQUE(id_sesi, id_soal, email)
);
CREATE TABLE IF NOT EXISTS t_log_transaksi (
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
`;

const PARENT_SCHEMA_URL = new URL('../../schema.sql', import.meta.url);
const SCHEMA_SQL = existsSync(PARENT_SCHEMA_URL)
	? readFileSync(PARENT_SCHEMA_URL, 'utf8')
	: INLINE_HOUSEKEEPING_SCHEMA;

function createMockD1Database() {
	const sqlite = new DatabaseSync(':memory:');
	sqlite.exec(SCHEMA_SQL);

	const makeStmt = (sql, params = []) => ({
		bind(...args) {
			return makeStmt(sql, args);
		},
		async all() {
			return { results: sqlite.prepare(sql).all(...params) };
		},
		async first() {
			return sqlite.prepare(sql).get(...params) ?? null;
		},
		async run() {
			const info = sqlite.prepare(sql).run(...params);
			return {
				success: true,
				meta: {
					changes: Number(info.changes),
					last_row_id: Number(info.lastInsertRowid || 0)
				}
			};
		}
	});

	return {
		sqlite,
		binding: {
			prepare(sql) {
				return makeStmt(sql);
			},
			async batch(stmts) {
				const out = [];
				for (const s of stmts) out.push(await s.run());
				return out;
			}
		}
	};
}

describe('CMS Worker Monthly Housekeeping Cron', () => {
	let mockDb;
	let sqlite;
	const nowMs = Date.UTC(2026, 11, 19, 20, 0, 0); // 20 Dec 2026 03:00 WIB
	const daysAgoIso = (days) => new Date(nowMs - days * 86_400_000).toISOString();
	const daysAheadIso = (days) => new Date(nowMs + days * 86_400_000).toISOString();
	const daysAgoDay = (days) => daysAgoIso(days).slice(0, 10);

	beforeEach(() => {
		mockDb = createMockD1Database();
		sqlite = mockDb.sqlite;
	});

	afterEach(() => {
		sqlite.close();
	});

	it('aborts all D1 pruning if Pages reconcile endpoint is unconfigured or fails', async () => {
		sqlite
			.prepare(
				`INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, created_at)
				 VALUES ('ORD-OLD-EXP', 'u@example.com', 'p1', 10000, 'EXPIRED', ?)`
			)
			.run(daysAgoIso(120));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('tok-old', 'u@example.com', ?, ?)`)
			.run(daysAgoIso(60), daysAgoIso(60));

		// Missing secret
		await assert.rejects(
			() =>
				runMonthlyHousekeeping(
					{
						DB: mockDb.binding,
						PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending'
					},
					{
						nowMs,
						fetcher: async () => {
							throw new Error('Should not fetch without secret');
						}
					}
				),
			/CRON_RECONCILE_SECRET/
		);

		// Pages returns HTTP 500
		await assert.rejects(
			() =>
				runMonthlyHousekeeping(
					{
						DB: mockDb.binding,
						PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
						CRON_RECONCILE_SECRET: 'cron-sec'
					},
					{
						nowMs,
						fetcher: async () => new Response('Internal error', { status: 500 })
					}
				),
			/500/
		);

		// Nothing should be pruned when Step 1 fails
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_log_transaksi').get().c, 1);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_user_sesi').get().c, 1);
	});

	it('prunes safely after Step 1 succeeds while preserving active/paid/pending/new records', async () => {
		// 1. Transactions
		const insertTx = sqlite.prepare(
			`INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, created_at)
			 VALUES (?, ?, 'p1', 10000, ?, ?)`
		);
		insertTx.run('TX-EXP-OLD', 'user@gmail.com', 'EXPIRED', daysAgoIso(95)); // prune
		insertTx.run('TX-FAIL-OLD', 'user@gmail.com', 'FAILED', daysAgoIso(91)); // prune
		insertTx.run('TX-EXP-RECENT', 'user@gmail.com', 'EXPIRED', daysAgoIso(40)); // keep (<90d)
		insertTx.run('TX-SUCCESS-OLD', 'user@gmail.com', 'SUCCESS', daysAgoIso(200)); // NEVER prune
		insertTx.run('TX-PENDING-OLD', 'user@gmail.com', 'PENDING', daysAgoIso(120)); // NEVER prune directly

		// 2. Sessions & Devices (Google user)
		sqlite
			.prepare(`INSERT INTO t_users (email, nama, sisa_kuota) VALUES ('user@gmail.com', 'User', 1)`)
			.run();
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES (?, 'user@gmail.com', ?, ?)`)
			.run('sesi-old', daysAgoIso(45), daysAgoIso(35)); // prune
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES (?, 'user@gmail.com', ?, ?)`)
			.run('sesi-new', daysAgoIso(10), daysAgoIso(5)); // keep

		sqlite
			.prepare(
				`INSERT INTO t_user_perangkat (email, device_id, label, dibuat, terakhir) VALUES ('user@gmail.com', ?, 'Chrome', ?, ?)`
			)
			.run('dev-old', daysAgoIso(40), daysAgoIso(25)); // prune
		sqlite
			.prepare(
				`INSERT INTO t_user_perangkat (email, device_id, label, dibuat, terakhir) VALUES ('user@gmail.com', ?, 'Chrome', ?, ?)`
			)
			.run('dev-new', daysAgoIso(10), daysAgoIso(10)); // keep

		sqlite
			.prepare(
				`INSERT INTO t_log_perangkat (email, device_id, aksi, hari, waktu) VALUES ('user@gmail.com', 'dev-old', 'daftar', ?, ?)`
			)
			.run(daysAgoDay(25), daysAgoIso(25)); // prune
		sqlite
			.prepare(
				`INSERT INTO t_log_perangkat (email, device_id, aksi, hari, waktu) VALUES ('user@gmail.com', 'dev-new', 'daftar', ?, ?)`
			)
			.run(daysAgoDay(10), daysAgoIso(10)); // keep

		// 3. Guests: one eligible orphan + several protected guests + regular Google user
		const insertGuest = sqlite.prepare(
			`INSERT INTO t_users (email, nama, sisa_kuota, batas_waktu) VALUES (?, 'Guest', ?, ?)`
		);

		// Eligible orphan guest (35d idle, 0 quota, expired/null batas_waktu, finished tryout, old EXPIRED tx)
		const orphanEmail = 'guest_orphan@guest.tuntasin.local';
		insertGuest.run(orphanEmail, 0, daysAgoIso(5));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-orp', ?, ?, ?)`)
			.run(orphanEmail, daysAgoIso(40), daysAgoIso(35));
		sqlite
			.prepare(
				`INSERT INTO t_user_perangkat (email, device_id, label, dibuat, terakhir) VALUES (?, 'd-orp', 'Edge', ?, ?)`
			)
			.run(orphanEmail, daysAgoIso(40), daysAgoIso(35));
		sqlite
			.prepare(
				`INSERT INTO t_log_perangkat (email, device_id, aksi, hari, waktu) VALUES (?, 'd-orp', 'daftar', ?, ?)`
			)
			.run(orphanEmail, daysAgoDay(40), daysAgoIso(40));
		sqlite
			.prepare(
				`INSERT INTO t_riwayat_tryout (id_sesi, timestamp, status_tryout, email) VALUES ('rt-orp', ?, 'Selesai', ?)`
			)
			.run(daysAgoIso(36), orphanEmail);
		sqlite
			.prepare(
				`INSERT INTO t_feedback_soal (id_sesi, id_soal, email, feedback, timestamp) VALUES ('rt-orp', 1, ?, 'bagus', ?)`
			)
			.run(orphanEmail, daysAgoIso(36));

		// Protected guest A: fresh session (10d ago)
		const freshGuest = 'guest_fresh@guest.tuntasin.local';
		insertGuest.run(freshGuest, 0, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-fresh', ?, ?, ?)`)
			.run(freshGuest, daysAgoIso(10), daysAgoIso(10));

		// Protected guest B: old idle (40d), but still has sisa_kuota = 1
		const quotaGuest = 'guest_quota@guest.tuntasin.local';
		insertGuest.run(quotaGuest, 1, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-quota', ?, ?, ?)`)
			.run(quotaGuest, daysAgoIso(40), daysAgoIso(40));

		// Protected guest C: old idle (40d), 0 quota, but batas_waktu still in future
		const timeGuest = 'guest_time@guest.tuntasin.local';
		insertGuest.run(timeGuest, 0, daysAheadIso(10));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-time', ?, ?, ?)`)
			.run(timeGuest, daysAgoIso(40), daysAgoIso(40));

		// Protected guest D: old idle (40d), 0 quota, but has SUCCESS transaction
		const paidGuest = 'guest_paid@guest.tuntasin.local';
		insertGuest.run(paidGuest, 0, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-paid', ?, ?, ?)`)
			.run(paidGuest, daysAgoIso(40), daysAgoIso(40));
		insertTx.run('TX-GUEST-PAID', paidGuest, 'SUCCESS', daysAgoIso(40));

		// Protected guest E: old idle (40d), 0 quota, but has PENDING transaction
		const pendGuest = 'guest_pend@guest.tuntasin.local';
		insertGuest.run(pendGuest, 0, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-pend', ?, ?, ?)`)
			.run(pendGuest, daysAgoIso(40), daysAgoIso(40));
		insertTx.run('TX-GUEST-PEND', pendGuest, 'PENDING', daysAgoIso(40));

		// Protected guest E2: old idle (40d), 0 quota, but has AMOUNT_MISMATCH transaction
		const mismatchGuest = 'guest_mismatch@guest.tuntasin.local';
		insertGuest.run(mismatchGuest, 0, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-mismatch', ?, ?, ?)`)
			.run(mismatchGuest, daysAgoIso(40), daysAgoIso(40));
		insertTx.run('TX-GUEST-MISMATCH', mismatchGuest, 'AMOUNT_MISMATCH', daysAgoIso(40));

		// Protected guest F: old idle (40d), 0 quota, but unfinished tryout ('Sedang')
		const busyGuest = 'guest_busy@guest.tuntasin.local';
		insertGuest.run(busyGuest, 0, null);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-busy', ?, ?, ?)`)
			.run(busyGuest, daysAgoIso(40), daysAgoIso(40));
		sqlite
			.prepare(
				`INSERT INTO t_riwayat_tryout (id_sesi, timestamp, status_tryout, email) VALUES ('rt-busy', ?, 'Sedang', ?)`
			)
			.run(daysAgoIso(40), busyGuest);

		// Protected guest G: zero timestamp records at all (fail-safe: must NOT delete)
		const noTsGuest = 'guest_nots@guest.tuntasin.local';
		insertGuest.run(noTsGuest, 0, null);

		// Protected regular Google user with 0 quota and >35d session
		const idleGoogle = 'idle.google@gmail.com';
		sqlite
			.prepare(`INSERT INTO t_users (email, nama, sisa_kuota) VALUES (?, 'Idle Google', 0)`)
			.run(idleGoogle);
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-goog', ?, ?, ?)`)
			.run(idleGoogle, daysAgoIso(45), daysAgoIso(45));

		let capturedAuth = '';
		const logs = [];
		const summary = await runMonthlyHousekeeping(
			{
				DB: mockDb.binding,
				PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
				CRON_RECONCILE_SECRET: 'cron-secret-123'
			},
			{
				nowMs,
				logger: { log: (...args) => logs.push(args.join(' ')) },
				fetcher: async (url, init) => {
					assert.equal(url, 'https://tuntasin.site/api/internal/reconcile-pending');
					assert.equal(init.method, 'POST');
					capturedAuth = init.headers.Authorization;
					return new Response(
						JSON.stringify({
							status: 'success',
							data: { checked: 2, activated: 1, expired: 1, stillPending: 0, skippedOffline: 0, errors: 0 }
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
			}
		);

		assert.equal(capturedAuth, 'Bearer cron-secret-123');
		assert.equal(summary.reconcile.activated, 1);
		assert.equal(summary.pruned.guests, 1);
		assert.equal(summary.pruned.guestChildRows, 5); // 1 each in per, log_per, riwayat, sesi, feedback
		assert.equal(summary.pruned.transactions, 2); // TX-EXP-OLD, TX-FAIL-OLD
		// Sessions >30d: quotaGuest, timeGuest, paidGuest, pendGuest, mismatchGuest, busyGuest, idleGoogle, sesi-old = 8 remaining old ones (orphan was deleted with guest)
		assert.equal(summary.pruned.sessions, 8);
		assert.equal(summary.pruned.devices, 1);
		assert.equal(summary.pruned.deviceLogs, 1);
		assert.equal(logs.length, 1);

		const remainingUsers = sqlite
			.prepare('SELECT email FROM t_users ORDER BY email')
			.all()
			.map((r) => r.email);
		assert.ok(!remainingUsers.includes(orphanEmail), 'Orphaned guest must be deleted');
		for (const protectedEmail of [
			'user@gmail.com',
			idleGoogle,
			freshGuest,
			quotaGuest,
			timeGuest,
			paidGuest,
			pendGuest,
			mismatchGuest,
			busyGuest,
			noTsGuest
		]) {
			assert.ok(remainingUsers.includes(protectedEmail), `${protectedEmail} must be preserved`);
		}

		// Orphan child tables must all be empty
		for (const table of [
			't_user_perangkat',
			't_log_perangkat',
			't_riwayat_tryout',
			't_user_sesi',
			't_feedback_soal'
		]) {
			const c = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE email = ?`).get(orphanEmail).c;
			assert.equal(c, 0, `${table} child rows for orphan guest should be removed`);
		}

		const remainingTx = sqlite
			.prepare('SELECT order_id FROM t_log_transaksi ORDER BY order_id')
			.all()
			.map((r) => r.order_id);
		assert.deepEqual(remainingTx, [
			'TX-EXP-RECENT',
			'TX-GUEST-MISMATCH',
			'TX-GUEST-PAID',
			'TX-GUEST-PEND',
			'TX-PENDING-OLD',
			'TX-SUCCESS-OLD'
		]);
	});

	it('runPendingReconcile runs Stage 1 only with safe default limit=25 and zero D1 deletions', async () => {
		sqlite
			.prepare(
				`INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, created_at)
				 VALUES ('TX-EXP-OLD', 'user@gmail.com', 'p1', 10000, 'EXPIRED', ?)`
			)
			.run(daysAgoIso(120));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('sesi-old', 'user@gmail.com', ?, ?)`)
			.run(daysAgoIso(45), daysAgoIso(45));

		let capturedBody = null;
		const res = await runPendingReconcile(
			{
				DB: mockDb.binding,
				PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
				CRON_RECONCILE_SECRET: 'cron-secret-123'
			},
			{
				nowMs,
				fetcher: async (url, init) => {
					capturedBody = JSON.parse(init.body);
					return new Response(
						JSON.stringify({
							status: 'success',
							data: { checked: 3, activated: 2, expired: 1, stillPending: 0, skippedOffline: 0, errors: 0 }
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
			}
		);

		assert.deepEqual(capturedBody, { staleMinutes: 60, expireAfterMinutes: 1440, limit: 25 });
		assert.equal(res.mode, 'reconcile_only');
		assert.equal(res.ranAt, new Date(nowMs).toISOString());
		assert.equal(res.reconcile.activated, 2);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_log_transaksi').get().c, 1);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_user_sesi').get().c, 1);
	});

	it('POST /reconcile defaults to reconcile_only with 0 D1 deletions even when old rows exist', async () => {
		sqlite
			.prepare(
				`INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, created_at)
				 VALUES ('TX-EXP-OLD', 'user@gmail.com', 'p1', 10000, 'EXPIRED', ?)`
			)
			.run(daysAgoIso(120));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('sesi-old', 'user@gmail.com', ?, ?)`)
			.run(daysAgoIso(45), daysAgoIso(45));
		const orphanEmail = 'guest_orphan@guest.tuntasin.local';
		sqlite
			.prepare(`INSERT INTO t_users (email, nama, sisa_kuota, batas_waktu) VALUES (?, 'Guest', 0, ?)`)
			.run(orphanEmail, daysAgoIso(5));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('t-orp', ?, ?, ?)`)
			.run(orphanEmail, daysAgoIso(40), daysAgoIso(35));

		let fetchCount = 0;
		const req = new Request('https://worker.example/reconcile', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: ''
		});

		const res = await handleReconcile(
			req,
			{
				DB: mockDb.binding,
				PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
				CRON_RECONCILE_SECRET: 'cron-secret-123'
			},
			{
				nowMs,
				fetcher: async () => {
					fetchCount++;
					return new Response(
						JSON.stringify({
							status: 'success',
							data: { checked: 1, activated: 1, expired: 0, stillPending: 0, skippedOffline: 0, errors: 0 }
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
			}
		);

		assert.equal(res.status, 200);
		const json = await res.json();
		assert.equal(json.success, true);
		assert.equal(json.result.mode, 'reconcile_only');
		assert.equal(json.result.reconcile.activated, 1);
		assert.equal(fetchCount, 1);

		// Zero D1 deletions in reconcile_only mode
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_log_transaksi').get().c, 1);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_user_sesi').get().c, 2);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_users').get().c, 1);
	});

	it('POST /reconcile with mode="full" runs Stage 1 + Stage 2 D1 pruning', async () => {
		sqlite
			.prepare(
				`INSERT INTO t_log_transaksi (order_id, email, paket, nominal, status, created_at)
				 VALUES ('TX-EXP-OLD', 'user@gmail.com', 'p1', 10000, 'EXPIRED', ?)`
			)
			.run(daysAgoIso(120));
		sqlite
			.prepare(`INSERT INTO t_user_sesi (token, email, dibuat, terakhir) VALUES ('sesi-old', 'user@gmail.com', ?, ?)`)
			.run(daysAgoIso(45), daysAgoIso(45));

		const req = new Request('https://worker.example/reconcile', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mode: 'full', staleMinutes: 30, limit: 10 })
		});

		let capturedBody = null;
		const res = await handleReconcile(
			req,
			{
				DB: mockDb.binding,
				PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
				CRON_RECONCILE_SECRET: 'cron-secret-123'
			},
			{
				nowMs,
				logger: { log: () => {} },
				fetcher: async (_url, init) => {
					capturedBody = JSON.parse(init.body);
					return new Response(
						JSON.stringify({
							status: 'success',
							data: { checked: 1, activated: 0, expired: 1, stillPending: 0, skippedOffline: 0, errors: 0 }
						}),
						{ status: 200, headers: { 'content-type': 'application/json' } }
					);
				}
			}
		);

		assert.equal(res.status, 200);
		assert.deepEqual(capturedBody, { staleMinutes: 30, expireAfterMinutes: 1440, limit: 10 });
		const json = await res.json();
		assert.equal(json.success, true);
		assert.equal(json.result.reconcile.expired, 1);
		assert.equal(json.result.pruned.transactions, 1);
		assert.equal(json.result.pruned.sessions, 1);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_log_transaksi').get().c, 0);
		assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM t_user_sesi').get().c, 0);
	});

	it('POST /reconcile rejects invalid mode with HTTP 400 and enforces verifyAccess in worker.fetch', async () => {
		const badReq = new Request('https://worker.example/reconcile', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mode: 'prune_only' })
		});
		const badRes = await handleReconcile(badReq, {
			DB: mockDb.binding,
			PAGES_RECONCILE_URL: 'https://tuntasin.site/api/internal/reconcile-pending',
			CRON_RECONCILE_SECRET: 'cron-secret-123'
		});
		assert.equal(badRes.status, 400);
		const badJson = await badRes.json();
		assert.equal(badJson.success, false);

		const unauthReq = new Request('https://worker.example/reconcile', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ mode: 'reconcile_only' })
		});
		const unauthRes = await worker.fetch(unauthReq, {
			ACCESS_TEAM_DOMAIN: 'https://team.cloudflareaccess.com',
			ACCESS_AUD: 'aud-123'
		});
		assert.equal(unauthRes.status, 403);
		const unauthJson = await unauthRes.json();
		assert.equal(unauthJson.success, false);
		assert.equal(unauthJson.error, 'Unauthorized');
	});
});
