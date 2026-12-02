// Sales reports for the sheet (read-only). Dates are WIB (UTC+7): an order at
// 01:00 WIB counts for that WIB day, not the UTC day before.

const WIB = "'+7 hours'";

/**
 * Rekap Penjualan rows: one per WIB day + paket + kode_promo.
 * konversi = percent of that row's orders that succeeded (0-100, one decimal).
 * harga_normal per order, first found of:
 *   1. data_payment.harga_normal (the price saved at purchase, when the app stores it),
 *   2. the paket's current price in t_paket_ujian,
 *   3. the highest no-promo paid amount ever seen for that paket (a deleted paket keeps a price).
 * diskon = sum over successful orders of (harga_normal - nominal); 0 when no price is known.
 * pembeli_baru / pembeli_ulang = successful orders that are / are not the buyer's first success.
 */
export const REKAP_SQL = `
  WITH first_buy AS (
    SELECT email, MIN(created_at) AS first_at FROM t_log_transaksi
    WHERE status = 'SUCCESS' AND email IS NOT NULL GROUP BY email
  ),
  paid_price AS (
    SELECT paket, MAX(nominal) AS harga FROM t_log_transaksi
    WHERE status = 'SUCCESS' AND COALESCE(kode_promo, '') = '' AND nominal > 0 GROUP BY paket
  ),
  priced AS (
    SELECT t.*,
      COALESCE(
        CASE WHEN json_valid(t.data_payment) THEN CAST(json_extract(t.data_payment, '$.harga_normal') AS INTEGER) END,
        p.harga,
        pp.harga
      ) AS harga_o
    FROM t_log_transaksi t
    LEFT JOIN t_paket_ujian p ON p.id_paket = t.paket
    LEFT JOIN paid_price pp ON pp.paket = t.paket
  )
  SELECT
    date(t.created_at, ${WIB}) AS hari,
    t.paket AS paket,
    COALESCE(t.kode_promo, '') AS kode_promo,
    COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' THEN t.nominal END), 0) AS total,
    SUM(t.status = 'SUCCESS') AS sukses,
    SUM(t.status = 'PENDING') AS pending,
    SUM(COALESCE(t.status, '') NOT IN ('SUCCESS', 'PENDING')) AS kedaluwarsa_gagal,
    COUNT(*) AS jumlah_order,
    ROUND(100.0 * SUM(t.status = 'SUCCESS') / COUNT(*), 1) AS konversi,
    MAX(t.harga_o) AS harga_normal,
    COALESCE(SUM(CASE WHEN t.status = 'SUCCESS' AND t.harga_o IS NOT NULL THEN t.harga_o - COALESCE(t.nominal, 0) END), 0) AS diskon,
    SUM(t.status = 'SUCCESS' AND t.created_at = f.first_at) AS pembeli_baru,
    SUM(t.status = 'SUCCESS' AND t.created_at > f.first_at) AS pembeli_ulang
  FROM priced t
  LEFT JOIN first_buy f ON f.email = t.email
  WHERE t.created_at IS NOT NULL
  GROUP BY hari, t.paket, COALESCE(t.kode_promo, '')
  ORDER BY hari DESC, total DESC
`;

const DAY = 86_400_000;
const wibDate = (ms) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 10);

/** Panel summary: today / 7 days / this month vs the period before, top paket and promo, stuck PENDING. */
export async function salesSummary(db, { nowMs = Date.now() } = {}) {
  const today = wibDate(nowMs);
  const since = wibDate(nowMs - 70 * DAY);
  const days =
    (
      await db
        .prepare(
          `SELECT date(created_at, ${WIB}) AS hari, COUNT(*) AS orders, SUM(status = 'SUCCESS') AS sukses,
                  COALESCE(SUM(CASE WHEN status = 'SUCCESS' THEN nominal END), 0) AS total
           FROM t_log_transaksi WHERE created_at IS NOT NULL AND date(created_at, ${WIB}) >= ?
           GROUP BY hari`,
        )
        .bind(since)
        .all()
    ).results || [];

  const sum = (from, to) => {
    const r = days.filter((d) => d.hari >= from && d.hari <= to).reduce(
      (a, d) => ({ total: a.total + Number(d.total || 0), orders: a.orders + Number(d.orders || 0), sukses: a.sukses + Number(d.sukses || 0) }),
      { total: 0, orders: 0, sukses: 0 },
    );
    return { ...r, konversi: r.orders ? Math.round((1000 * r.sukses) / r.orders) / 10 : 0 };
  };
  const shift = (date, n) => wibDate(Date.parse(`${date}T00:00:00+07:00`) + n * DAY);
  const monthStart = `${today.slice(0, 8)}01`;
  const dayOfMonth = Number(today.slice(8, 10));
  const prevMonthStart = (() => {
    const [y, m] = today.slice(0, 7).split("-").map(Number);
    return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  })();
  // Previous month over the same number of days (1st up to the same day of the month).
  const prevMonthEnd = (() => {
    const lastDay = new Date(Date.UTC(Number(prevMonthStart.slice(0, 4)), Number(prevMonthStart.slice(5, 7)), 0)).getUTCDate();
    return `${prevMonthStart.slice(0, 8)}${String(Math.min(dayOfMonth, lastDay)).padStart(2, "0")}`;
  })();

  const top = async (col) =>
    (
      await db
        .prepare(
          `SELECT ${col} AS nama, SUM(status = 'SUCCESS') AS sukses FROM t_log_transaksi
           WHERE date(created_at, ${WIB}) >= ? AND ${col} IS NOT NULL AND ${col} != ''
           GROUP BY ${col} HAVING sukses > 0 ORDER BY sukses DESC LIMIT 1`,
        )
        .bind(monthStart)
        .first()
    ) || null;

  const pending = await db
    .prepare("SELECT COUNT(*) AS n FROM t_log_transaksi WHERE status = 'PENDING' AND datetime(created_at) <= datetime(?)")
    .bind(new Date(nowMs - 3_600_000).toISOString())
    .first();

  return {
    today: { now: sum(today, today), before: sum(shift(today, -1), shift(today, -1)) },
    week: { now: sum(shift(today, -6), today), before: sum(shift(today, -13), shift(today, -7)) },
    month: { now: sum(monthStart, today), before: sum(prevMonthStart, prevMonthEnd) },
    topPaket: await top("paket"),
    topPromo: await top("kode_promo"),
    pendingOver1h: Number((pending && pending.n) || 0),
  };
}
