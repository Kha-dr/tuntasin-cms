/**
 * Read-only raw analytics export for CMS AI (`POST /analytics/export`).
 * Exports pseudonymized rows (`user_key`) from `users`, `transactions`, `tryouts`,
 * and `feedback` without exposing PII (`email`, `nama`, `token_sesi`, `device_id`,
 * `kode_referral`, `reference`, raw `data_payment`, or `data_callback`).
 *
 * `data_skor` (and `daftar_soal`/`data_jawaban` when `includeAnswers: true`) are
 * parsed from JSON when valid JSON objects/arrays, or returned as raw string/null.
 */

export const ANALYTICS_DATASETS = ['users', 'transactions', 'tryouts', 'feedback'];
export const DEFAULT_LIMIT = 5000;
export const MAX_LIMIT = 10000;
const DEFAULT_DAYS = 30;
const DAY_MS = 86_400_000;

function badRequest(error) {
  return Response.json({ success: false, error }, { status: 400 });
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
}

function defaultSince(nowMs = Date.now()) {
  return new Date(nowMs - DEFAULT_DAYS * DAY_MS).toISOString().slice(0, 10);
}

function parseJsonField(raw) {
  if (typeof raw !== 'string') return raw ?? null;
  const trimmed = raw.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return raw;
  try {
    return JSON.parse(trimmed);
  } catch {
    return raw;
  }
}

async function makeUserKey(email, salt, cache) {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  if (cache.has(normalized)) return cache.get(normalized);

  const bytes = new TextEncoder().encode(`${normalized}:${salt}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  const key = hex.slice(0, 12);
  cache.set(normalized, key);
  return key;
}

const USERS_SQL = `
  WITH perangkat_agg AS (
    SELECT lower(trim(email)) AS email_norm, COUNT(*) AS device_count
    FROM t_user_perangkat
    WHERE email IS NOT NULL
    GROUP BY lower(trim(email))
  ),
  activity_events AS (
    SELECT lower(trim(email)) AS email_norm, dibuat AS ts
    FROM t_user_sesi
    WHERE email IS NOT NULL AND dibuat IS NOT NULL AND dibuat != ''
    UNION ALL
    SELECT lower(trim(email)) AS email_norm, terakhir AS ts
    FROM t_user_sesi
    WHERE email IS NOT NULL AND terakhir IS NOT NULL AND terakhir != ''
    UNION ALL
    SELECT lower(trim(email)) AS email_norm, timestamp AS ts
    FROM t_riwayat_tryout
    WHERE email IS NOT NULL AND timestamp IS NOT NULL AND timestamp != ''
    UNION ALL
    SELECT lower(trim(email)) AS email_norm, timestamp_mulai AS ts
    FROM t_riwayat_tryout
    WHERE email IS NOT NULL AND timestamp_mulai IS NOT NULL AND timestamp_mulai != ''
    UNION ALL
    SELECT lower(trim(email)) AS email_norm, timestamp_selesai AS ts
    FROM t_riwayat_tryout
    WHERE email IS NOT NULL AND timestamp_selesai IS NOT NULL AND timestamp_selesai != ''
  ),
  activity_agg AS (
    SELECT email_norm, MIN(ts) AS first_seen, MAX(ts) AS last_seen
    FROM activity_events
    GROUP BY email_norm
  )
  SELECT
    u.email,
    CASE WHEN lower(trim(u.email)) LIKE 'guest\\_%@guest.tuntasin.local' ESCAPE '\\' THEN 1 ELSE 0 END AS is_guest,
    u.sisa_kuota,
    u.batas_waktu,
    CASE WHEN u.kode_referral IS NOT NULL AND trim(u.kode_referral) != '' THEN 1 ELSE 0 END AS has_referral_code,
    u.referral_rewarded,
    u.pdp_accepted_at,
    CASE WHEN u.dibekukan THEN 1 ELSE 0 END AS dibekukan,
    COALESCE(p.device_count, 0) AS device_count,
    a.first_seen,
    a.last_seen
  FROM t_users u
  LEFT JOIN perangkat_agg p ON p.email_norm = lower(trim(u.email))
  LEFT JOIN activity_agg a ON a.email_norm = lower(trim(u.email))
  ORDER BY COALESCE(a.last_seen, u.pdp_accepted_at, '') DESC, u.rowid DESC
  LIMIT ?
`;

const TRANSACTIONS_SQL = `
  SELECT
    order_id,
    email,
    paket,
    nominal,
    CASE
      WHEN json_valid(data_payment) THEN CAST(json_extract(data_payment, '$.harga_normal') AS INTEGER)
      ELSE NULL
    END AS harga_normal,
    kode_promo,
    status,
    created_at,
    updated_at
  FROM t_log_transaksi
  WHERE date(created_at) >= ?
    AND (? IS NULL OR date(created_at) <= ?)
  ORDER BY created_at DESC, rowid DESC
  LIMIT ?
`;

const TRYOUTS_BASE_SQL = `
  SELECT
    id_sesi,
    email,
    id_jenis,
    status_tryout,
    timestamp,
    timestamp_mulai,
    timestamp_selesai,
    parent_session_id,
    kuota_terpakai,
    auto_closed,
    review_opened_at,
    data_skor
  FROM t_riwayat_tryout
  WHERE date(timestamp) >= ?
    AND (? IS NULL OR date(timestamp) <= ?)
  ORDER BY timestamp DESC, rowid DESC
  LIMIT ?
`;

const TRYOUTS_WITH_ANSWERS_SQL = `
  SELECT
    id_sesi,
    email,
    id_jenis,
    status_tryout,
    timestamp,
    timestamp_mulai,
    timestamp_selesai,
    parent_session_id,
    kuota_terpakai,
    auto_closed,
    review_opened_at,
    data_skor,
    daftar_soal,
    data_jawaban
  FROM t_riwayat_tryout
  WHERE date(timestamp) >= ?
    AND (? IS NULL OR date(timestamp) <= ?)
  ORDER BY timestamp DESC, rowid DESC
  LIMIT ?
`;

const FEEDBACK_SQL = `
  SELECT
    id,
    id_sesi,
    id_soal,
    email,
    feedback,
    timestamp
  FROM t_feedback_soal
  WHERE date(timestamp) >= ?
    AND (? IS NULL OR date(timestamp) <= ?)
  ORDER BY timestamp DESC, id DESC
  LIMIT ?
`;

export async function handleAnalyticsExport(request, env, options = {}) {
  try {
    const rawBody = await request.text();
    let body = {};
    if (rawBody.trim()) {
      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return badRequest('Invalid JSON body');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return badRequest('Invalid JSON body');
      }
      body = parsed;
    }

    let datasets = ANALYTICS_DATASETS;
    if (body.datasets !== undefined) {
      if (!Array.isArray(body.datasets) || body.datasets.length === 0) {
        return badRequest('datasets must be a non-empty array');
      }
      const invalid = body.datasets.filter((d) => typeof d !== 'string' || !ANALYTICS_DATASETS.includes(d));
      if (invalid.length) {
        return badRequest(`Invalid dataset(s): ${invalid.join(', ')}. Allowed: ${ANALYTICS_DATASETS.join(', ')}`);
      }
      datasets = [...new Set(body.datasets)];
    }

    const since = body.since === undefined ? defaultSince(options.nowMs) : body.since;
    if (!isValidIsoDate(since)) {
      return badRequest('Invalid since: must be YYYY-MM-DD');
    }

    let until = null;
    if (body.until !== undefined && body.until !== null && body.until !== '') {
      if (!isValidIsoDate(body.until)) {
        return badRequest('Invalid until: must be YYYY-MM-DD');
      }
      until = body.until;
    }

    let limit = DEFAULT_LIMIT;
    if (body.limit !== undefined) {
      if (
        body.limit === null ||
        body.limit === '' ||
        typeof body.limit === 'boolean' ||
        !Number.isFinite(Number(body.limit))
      ) {
        return badRequest('Invalid limit: must be a positive number');
      }
      limit = Math.min(MAX_LIMIT, Math.max(1, Math.trunc(Number(body.limit))));
    }

    if (body.includeAnswers !== undefined && typeof body.includeAnswers !== 'boolean') {
      return badRequest('Invalid includeAnswers: must be a boolean');
    }
    const includeAnswers = body.includeAnswers === true;

    const salt = env.ANALYTICS_SALT || env.ACCESS_AUD || 'tuntasin-analytics';
    const keyCache = new Map();
    const hashEmail = (email) => makeUserKey(email, salt, keyCache);

    const outDatasets = {};
    const counts = {};

    if (datasets.includes('users')) {
      const { results = [] } = await env.DB.prepare(USERS_SQL).bind(limit).all();
      const rows = [];
      for (const r of results) {
        rows.push({
          user_key: await hashEmail(r.email),
          is_guest: Number(r.is_guest || 0),
          sisa_kuota: r.sisa_kuota ?? 0,
          batas_waktu: r.batas_waktu ?? null,
          has_referral_code: Number(r.has_referral_code || 0),
          referral_rewarded: r.referral_rewarded ?? 0,
          pdp_accepted_at: r.pdp_accepted_at ?? null,
          dibekukan: Number(r.dibekukan || 0),
          device_count: Number(r.device_count || 0),
          first_seen: r.first_seen ?? null,
          last_seen: r.last_seen ?? null,
        });
      }
      outDatasets.users = rows;
      counts.users = rows.length;
    }

    if (datasets.includes('transactions')) {
      const { results = [] } = await env.DB.prepare(TRANSACTIONS_SQL)
        .bind(since, until, until, limit)
        .all();
      const rows = [];
      for (const r of results) {
        rows.push({
          order_id: r.order_id,
          user_key: await hashEmail(r.email),
          paket: r.paket ?? null,
          nominal: r.nominal ?? null,
          harga_normal: r.harga_normal ?? null,
          kode_promo: r.kode_promo ?? null,
          status: r.status ?? null,
          created_at: r.created_at ?? null,
          updated_at: r.updated_at ?? null,
        });
      }
      outDatasets.transactions = rows;
      counts.transactions = rows.length;
    }

    if (datasets.includes('tryouts')) {
      const sql = includeAnswers ? TRYOUTS_WITH_ANSWERS_SQL : TRYOUTS_BASE_SQL;
      const { results = [] } = await env.DB.prepare(sql)
        .bind(since, until, until, limit)
        .all();
      const rows = [];
      for (const r of results) {
        const row = {
          id_sesi: r.id_sesi,
          user_key: await hashEmail(r.email),
          id_jenis: r.id_jenis ?? null,
          status_tryout: r.status_tryout ?? null,
          timestamp: r.timestamp ?? null,
          timestamp_mulai: r.timestamp_mulai ?? null,
          timestamp_selesai: r.timestamp_selesai ?? null,
          parent_session_id: r.parent_session_id ?? null,
          kuota_terpakai: r.kuota_terpakai ?? 0,
          auto_closed: r.auto_closed ?? 0,
          review_opened_at: r.review_opened_at ?? null,
          data_skor: parseJsonField(r.data_skor),
        };
        if (includeAnswers) {
          row.daftar_soal = parseJsonField(r.daftar_soal);
          row.data_jawaban = parseJsonField(r.data_jawaban);
        }
        rows.push(row);
      }
      outDatasets.tryouts = rows;
      counts.tryouts = rows.length;
    }

    if (datasets.includes('feedback')) {
      const { results = [] } = await env.DB.prepare(FEEDBACK_SQL)
        .bind(since, until, until, limit)
        .all();
      const rows = [];
      for (const r of results) {
        rows.push({
          id: r.id,
          id_sesi: r.id_sesi ?? null,
          id_soal: r.id_soal ?? null,
          user_key: await hashEmail(r.email),
          feedback: r.feedback ?? null,
          timestamp: r.timestamp ?? null,
        });
      }
      outDatasets.feedback = rows;
      counts.feedback = rows.length;
    }

    return Response.json({
      success: true,
      exportedAt: new Date(options.nowMs ?? Date.now()).toISOString(),
      params: {
        datasets,
        since,
        until,
        limit,
        includeAnswers,
      },
      counts,
      datasets: outDatasets,
    });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
