const DEFAULT_TX_PRUNE_DAYS = 90;
const DEFAULT_SESSION_IDLE_DAYS = 30;
const DEFAULT_GUEST_IDLE_DAYS = 30;
const DEFAULT_DEVICE_IDLE_DAYS = 24;
const DEFAULT_DEVICE_LOG_KEEP_DAYS = 24;
const DEFAULT_STALE_MINUTES = 60;
const DEFAULT_EXPIRE_AFTER_MINUTES = 24 * 60;
const DEFAULT_RECONCILE_LIMIT = 25;
const MAX_RECONCILE_LIMIT = 100;
const GUEST_SELECT_BATCH_SIZE = 500;
const GUEST_DELETE_CHUNK_SIZE = 50;
const GUEST_MAX_ROUNDS = 20;

function parsePositiveInt(value, fallback) {
	if (value === undefined || value === null || value === '') return fallback;
	const parsed = Number(value);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function getChanges(result) {
	if (!result) return 0;
	if (typeof result.meta?.changes === 'number') return result.meta.changes;
	if (typeof result.changes === 'number') return result.changes;
	return 0;
}

/**
 * Step 1: Call the existing Cloudflare Pages internal reconciliation endpoint so stale
 * `PENDING` invoices are checked against Duitku `transactionStatus` before any D1 pruning.
 * Never swallows non-2xx or non-success responses — throws so Step 2 aborts safely.
 */
async function reconcilePendingViaPages({
	reconcileUrl,
	reconcileSecret,
	fetcher,
	staleMinutes,
	expireAfterMinutes,
	reconcileLimit
}) {
	if (!reconcileUrl) {
		throw new Error('PAGES_RECONCILE_URL belum dikonfigurasi pada Worker.');
	}
	if (!reconcileSecret) {
		throw new Error('CRON_RECONCILE_SECRET belum dikonfigurasi pada Worker.');
	}

	const response = await fetcher(reconcileUrl, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${reconcileSecret}`,
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({
			staleMinutes,
			expireAfterMinutes,
			limit: reconcileLimit
		})
	});

	const rawText = await response.text();
	let payload = null;
	try {
		payload = rawText ? JSON.parse(rawText) : null;
	} catch {
		payload = null;
	}

	if (!response.ok || payload?.status !== 'success' || !payload?.data) {
		const reason = payload?.message || rawText.slice(0, 200) || `HTTP ${response.status}`;
		throw new Error(`Reconcile Pages gagal (${response.status}): ${reason}`);
	}

	return payload.data;
}

async function selectOrphanedGuestBatch(
	db,
	{ nowIso, guestCutoffIso, limit = GUEST_SELECT_BATCH_SIZE }
) {
	const result = await db
		.prepare(
			`SELECT u.email
			 FROM t_users u
			 WHERE u.email LIKE 'guest\\_%@guest.tuntasin.local' ESCAPE '\\'
			   AND COALESCE(u.sisa_kuota, 0) <= 0
			   AND (
			     u.batas_waktu IS NULL
			     OR trim(u.batas_waktu) = ''
			     OR (datetime(u.batas_waktu) IS NOT NULL AND datetime(u.batas_waktu) < datetime(?))
			   )
			   AND NOT EXISTS (
			     SELECT 1 FROM t_log_transaksi tx
			     WHERE tx.email = u.email AND tx.status IN ('SUCCESS', 'PENDING', 'AMOUNT_MISMATCH')
			   )
			   AND NOT EXISTS (
			     SELECT 1 FROM t_riwayat_tryout rt
			     WHERE rt.email = u.email AND COALESCE(rt.status_tryout, '') != 'Selesai'
			   )
			   AND (
			     SELECT MAX(dt) FROM (
			       SELECT datetime(s.terakhir) AS dt FROM t_user_sesi s WHERE s.email = u.email AND s.terakhir IS NOT NULL
			       UNION ALL
			       SELECT datetime(tx2.created_at) AS dt FROM t_log_transaksi tx2 WHERE tx2.email = u.email AND tx2.created_at IS NOT NULL
			       UNION ALL
			       SELECT datetime(tx3.updated_at) AS dt FROM t_log_transaksi tx3 WHERE tx3.email = u.email AND tx3.updated_at IS NOT NULL
			       UNION ALL
			       SELECT datetime(rt2.timestamp) AS dt FROM t_riwayat_tryout rt2 WHERE rt2.email = u.email AND rt2.timestamp IS NOT NULL
			       UNION ALL
			       SELECT datetime(p.terakhir) AS dt FROM t_user_perangkat p WHERE p.email = u.email AND p.terakhir IS NOT NULL
			     )
			   ) IS NOT NULL
			   AND (
			     SELECT MAX(dt) FROM (
			       SELECT datetime(s.terakhir) AS dt FROM t_user_sesi s WHERE s.email = u.email AND s.terakhir IS NOT NULL
			       UNION ALL
			       SELECT datetime(tx2.created_at) AS dt FROM t_log_transaksi tx2 WHERE tx2.email = u.email AND tx2.created_at IS NOT NULL
			       UNION ALL
			       SELECT datetime(tx3.updated_at) AS dt FROM t_log_transaksi tx3 WHERE tx3.email = u.email AND tx3.updated_at IS NOT NULL
			       UNION ALL
			       SELECT datetime(rt2.timestamp) AS dt FROM t_riwayat_tryout rt2 WHERE rt2.email = u.email AND rt2.timestamp IS NOT NULL
			       UNION ALL
			       SELECT datetime(p.terakhir) AS dt FROM t_user_perangkat p WHERE p.email = u.email AND p.terakhir IS NOT NULL
			     )
			   ) < datetime(?)
			 LIMIT ?`
		)
		.bind(nowIso, guestCutoffIso, limit)
		.all();

	return (result?.results || []).map((row) => row.email).filter(Boolean);
}

async function deleteGuestChunk(db, emails) {
	if (emails.length === 0) return { deletedUsers: 0, deletedChildRows: 0 };

	const placeholders = emails.map(() => '?').join(', ');
	const childTables = [
		't_user_perangkat',
		't_log_perangkat',
		't_riwayat_tryout',
		't_user_sesi',
		't_feedback_soal'
	];

	const statements = childTables.map((table) =>
		db.prepare(`DELETE FROM ${table} WHERE email IN (${placeholders})`).bind(...emails)
	);
	statements.push(
		db.prepare(`DELETE FROM t_users WHERE email IN (${placeholders})`).bind(...emails)
	);

	const results = await db.batch(statements);
	const userResult = results[results.length - 1];
	const childChanges = results.slice(0, -1).reduce((sum, res) => sum + getChanges(res), 0);

	return {
		deletedUsers: getChanges(userResult),
		deletedChildRows: childChanges
	};
}

/**
 * Stage 1 only: reconciles stale `PENDING` orders via Cloudflare Pages + Duitku API
 * without running any D1 pruning. Safe to trigger manually anytime from CMS.
 */
export async function runPendingReconcile(env, options = {}) {
	const nowMs = options.nowMs ?? Date.now();
	const fetcher = options.fetcher ?? globalThis.fetch;

	const reconcileUrl = String(options.reconcileUrl ?? env?.PAGES_RECONCILE_URL ?? '').trim();
	const reconcileSecret = String(
		options.reconcileSecret ?? env?.CRON_RECONCILE_SECRET ?? ''
	).trim();

	const staleMinutes = parsePositiveInt(options.staleMinutes, DEFAULT_STALE_MINUTES);
	const expireAfterMinutes = parsePositiveInt(
		options.expireAfterMinutes,
		DEFAULT_EXPIRE_AFTER_MINUTES
	);
	const reconcileLimit = Math.min(
		MAX_RECONCILE_LIMIT,
		parsePositiveInt(options.limit ?? options.reconcileLimit, DEFAULT_RECONCILE_LIMIT)
	);

	const reconcile = await reconcilePendingViaPages({
		reconcileUrl,
		reconcileSecret,
		fetcher,
		staleMinutes,
		expireAfterMinutes,
		reconcileLimit
	});

	return {
		ranAt: new Date(nowMs).toISOString(),
		mode: 'reconcile_only',
		reconcile
	};
}

/**
 * Runs monthly D1 housekeeping:
 * 1) Reconciles stale `PENDING` orders through Cloudflare Pages + Duitku API.
 * 2) Only if Step 1 succeeds, prunes orphaned passive guests, old terminal transactions (>90d),
 *    expired login sessions (>30d), and idle device rows (>24d).
 */
export async function runMonthlyHousekeeping(env, options = {}) {
	const nowMs = options.nowMs ?? Date.now();
	const logger = options.logger ?? console;

	const txPruneDays = parsePositiveInt(env?.TX_PRUNE_DAYS, DEFAULT_TX_PRUNE_DAYS);
	const sessionIdleDays = parsePositiveInt(env?.SESSION_IDLE_DAYS, DEFAULT_SESSION_IDLE_DAYS);
	const guestIdleDays = parsePositiveInt(env?.GUEST_IDLE_DAYS, DEFAULT_GUEST_IDLE_DAYS);
	const deviceIdleDays = parsePositiveInt(env?.DEVICE_IDLE_DAYS, DEFAULT_DEVICE_IDLE_DAYS);
	const deviceLogKeepDays = parsePositiveInt(
		env?.DEVICE_LOG_KEEP_DAYS,
		DEFAULT_DEVICE_LOG_KEEP_DAYS
	);

	const { ranAt: nowIso, reconcile } = await runPendingReconcile(env, {
		...options,
		nowMs
	});

	if (!env?.DB) {
		throw new Error('Binding D1 DB tidak tersedia pada Worker.');
	}
	const txCutoffIso = new Date(nowMs - txPruneDays * 86_400_000).toISOString();
	const sessionCutoffIso = new Date(nowMs - sessionIdleDays * 86_400_000).toISOString();
	const guestCutoffIso = new Date(nowMs - guestIdleDays * 86_400_000).toISOString();
	const deviceCutoffIso = new Date(nowMs - deviceIdleDays * 86_400_000).toISOString();
	const deviceLogCutoffDay = new Date(nowMs - deviceLogKeepDays * 86_400_000)
		.toISOString()
		.slice(0, 10);

	// Order matters: evaluate orphaned guests BEFORE pruning old `t_user_sesi` and `t_log_transaksi`
	// so every guest still retains its timestamp evidence for the strict > 30 day activity check.
	let prunedGuests = 0;
	let prunedGuestChildRows = 0;
	for (let round = 0; round < GUEST_MAX_ROUNDS; round++) {
		const emails = await selectOrphanedGuestBatch(env.DB, {
			nowIso,
			guestCutoffIso
		});
		if (emails.length === 0) break;

		for (let i = 0; i < emails.length; i += GUEST_DELETE_CHUNK_SIZE) {
			const chunk = emails.slice(i, i + GUEST_DELETE_CHUNK_SIZE);
			const deleted = await deleteGuestChunk(env.DB, chunk);
			prunedGuests += deleted.deletedUsers;
			prunedGuestChildRows += deleted.deletedChildRows;
		}

		if (emails.length < GUEST_SELECT_BATCH_SIZE) break;
	}

	// Only delete EXPIRED / FAILED rows older than 90 days; NEVER delete PENDING or SUCCESS.
	const [txRes, sesiRes, devLogRes, devRes] = await env.DB.batch([
		env.DB.prepare(
			`DELETE FROM t_log_transaksi
			 WHERE status IN ('EXPIRED', 'FAILED')
			   AND created_at IS NOT NULL
			   AND datetime(created_at) IS NOT NULL
			   AND datetime(created_at) < datetime(?)`
		).bind(txCutoffIso),
		env.DB.prepare(
			`DELETE FROM t_user_sesi
			 WHERE terakhir IS NOT NULL
			   AND datetime(terakhir) IS NOT NULL
			   AND datetime(terakhir) < datetime(?)`
		).bind(sessionCutoffIso),
		env.DB.prepare(`DELETE FROM t_log_perangkat WHERE hari < ?`).bind(deviceLogCutoffDay),
		env.DB.prepare(
			`DELETE FROM t_user_perangkat
			 WHERE terakhir IS NOT NULL
			   AND datetime(terakhir) IS NOT NULL
			   AND datetime(terakhir) < datetime(?)`
		).bind(deviceCutoffIso)
	]);

	const summary = {
		ranAt: nowIso,
		reconcile,
		pruned: {
			guests: prunedGuests,
			guestChildRows: prunedGuestChildRows,
			transactions: getChanges(txRes),
			sessions: getChanges(sesiRes),
			deviceLogs: getChanges(devLogRes),
			devices: getChanges(devRes)
		}
	};

	logger.log('[housekeeping] Monthly cron finished:', JSON.stringify(summary));
	return summary;
}
