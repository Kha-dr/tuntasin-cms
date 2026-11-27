export async function handleImport(request, env) {
  try {
    const { action, table, headers, rows, isFirstChunk } = await request.json();
    const allowedTables = [
      "t_bank_soal",
      "t_blueprint_ujian",
      "t_paket_ujian",
      "t_blogs",
      "t_promo",
      "t_sla",
      "t_referral_config",
    ];

    if (!allowedTables.includes(table)) {
      return Response.json(
        { success: false, error: "Invalid table name" },
        { status: 400 },
      );
    }

    if (!["replace", "insert"].includes(action)) {
      return Response.json(
        { success: false, error: "Invalid action" },
        { status: 400 },
      );
    }

    const statements = [];

    // Only clear table if it's the first chunk of a 'replace' action
    if (action === "replace" && isFirstChunk) {
      statements.push(env.DB.prepare(`DELETE FROM ${table}`));
    }

    if (rows && rows.length > 0) {
      const placeholders = headers.map(() => "?").join(", ");
      const columns = headers.join(", ");
      // Use INSERT OR REPLACE to handle duplicate IDs by updating existing rows (Upsert)
      const sql = `INSERT OR REPLACE INTO ${table} (${columns}) VALUES (${placeholders})`;

      for (const row of rows) {
        const normalizedRow = row.map((val) =>
          typeof val === "boolean" ? (val ? 1 : 0) : val,
        );
        statements.push(env.DB.prepare(sql).bind(...normalizedRow));
      }
    }

    if (statements.length === 0) {
      return Response.json({ success: true, result: [] });
    }

    const results = await env.DB.batch(statements);
    return Response.json({ success: true, result: results });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
