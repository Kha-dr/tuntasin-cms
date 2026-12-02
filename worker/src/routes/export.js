import { REKAP_SQL, salesSummary } from "../lib/sales.js";

export async function handleExport(request, env) {
  try {
    const { table, limit, offset } = await request.json();
    const allowedTables = [
      "t_bank_soal",
      "t_blueprint_ujian",
      "t_paket_ujian",
      "t_feedback_soal",
      "t_promo",
      "t_log_transaksi",
      "t_blogs",
      "t_sla",
      "t_referral_config",
      "rekap_akun",
      "ringkasan_penjualan",
      "t_archetype_rules",
      "t_insight_rules",
    ];

    if (!allowedTables.includes(table)) {
      return Response.json(
        { success: false, error: "Invalid table name" },
        { status: 400 },
      );
    }

    // Rekap Penjualan: per WIB day + paket + promo, every status (lib/sales.js).
    if (table === "t_log_transaksi") {
      const result = await env.DB.prepare(REKAP_SQL).all();
      return Response.json({ success: true, result: result.results });
    }

    // Panel summary on the Rekap Penjualan tab (read-only).
    if (table === "ringkasan_penjualan") {
      return Response.json({ success: true, result: await salesSummary(env.DB) });
    }

    // Accounts showing signs of sharing in the last 30 days (device limit refusals,
    // repeated device removals) and every frozen account. Read-only report.
    if (table === "rekap_akun") {
      const sql = `
        SELECT
          u.email,
          u.nama,
          CASE WHEN u.dibekukan THEN 1 ELSE 0 END AS dibekukan,
          (SELECT COUNT(*) FROM t_user_perangkat p WHERE p.email = u.email) AS perangkat_terdaftar,
          COUNT(DISTINCT CASE WHEN l.aksi IN ('tolak_mulai', 'tolak_review', 'tolak_hapus', 'tolak_keluar') THEN l.device_id END) AS perangkat_ditolak,
          SUM(CASE WHEN l.aksi = 'tolak_mulai' THEN 1 ELSE 0 END) AS tolak_mulai,
          SUM(CASE WHEN l.aksi = 'tolak_review' THEN 1 ELSE 0 END) AS tolak_pembahasan,
          SUM(CASE WHEN l.aksi IN ('tolak_hapus', 'tolak_keluar') THEN 1 ELSE 0 END) AS tolak_hapus_keluar,
          SUM(CASE WHEN l.aksi = 'hapus' THEN 1 ELSE 0 END) AS hapus_perangkat,
          MAX(l.waktu) AS terakhir
        FROM t_users u
        LEFT JOIN t_log_perangkat l ON l.email = u.email AND l.hari >= date('now', '-30 day')
        GROUP BY u.email
        HAVING perangkat_ditolak > 0 OR hapus_perangkat >= 2 OR u.dibekukan
        ORDER BY u.dibekukan DESC, perangkat_ditolak DESC, tolak_mulai + tolak_pembahasan DESC
      `;
      const result = await env.DB.prepare(sql).all();
      return Response.json({ success: true, result: result.results });
    }

    // Get total count for progress tracking
    const countResult = await env.DB.prepare(
      `SELECT count(*) as total FROM ${table}`,
    ).first();
    const total = countResult.total;

    // Stable order, otherwise LIMIT/OFFSET pages can skip or repeat rows.
    let query = `SELECT * FROM ${table} ORDER BY rowid`;
    const params = [];

    if (limit !== undefined && offset !== undefined) {
      query += ` LIMIT ? OFFSET ?`;
      params.push(limit, offset);
    }

    const result = await env.DB.prepare(query)
      .bind(...params)
      .all();
    let finalResults = result.results;

    return Response.json({
      success: true,
      result: finalResults,
      total: total,
      offset: offset,
      limit: limit,
    });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
