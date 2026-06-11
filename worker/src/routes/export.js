export async function handleExport(request, env) {
  try {
    const { table } = await request.json();
    const allowedTables = [
      "t_bank_soal",
      "t_blueprint_ujian",
      "t_paket_ujian",
      "t_feedback_soal",
      "t_log_transaksi",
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
          paket
        FROM t_log_transaksi
        WHERE status = 'SUCCESS'
        GROUP BY date(created_at), paket
      `;
      const result = await env.DB.prepare(sql).all();
      return Response.json({ success: true, result: result.results });
    }

    const result = await env.DB.prepare(`SELECT * FROM ${table}`).all();
    return Response.json({ success: true, result: result.results });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
