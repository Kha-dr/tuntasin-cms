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
    ];

    if (!allowedTables.includes(table)) {
      return Response.json(
        { success: false, error: "Invalid table name" },
        { status: 400 },
      );
    }

    if (table === "t_log_transaksi") {
      const sql = `
        SELECT 
          date(created_at) as hari, 
          sum(nominal) as total, 
          count(1) as jumlah, 
          paket,
          kode_promo
        FROM t_log_transaksi
        WHERE status = 'SUCCESS'
        GROUP BY date(created_at), paket, kode_promo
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
