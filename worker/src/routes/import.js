export async function handleImport(request, env) {
  try {
    const { action, table, headers, rows } = await request.json();
    const allowedTables = ["t_bank_soal", "t_blueprint_ujian", "t_paket_ujian"];

    if (!allowedTables.includes(table)) {
      return Response.json(
        { success: false, error: "Invalid or unauthorized table name" },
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

    if (action === "replace") {
      statements.push(env.DB.prepare(`DELETE FROM ${table}`));
    }

    const placeholders = headers.map(() => "?").join(", ");
    const columns = headers.join(", ");
    // Use INSERT OR REPLACE to handle duplicate IDs by updating existing rows (Upsert)
    const sql = `INSERT OR REPLACE INTO ${table} (${columns}) VALUES (${placeholders})`;

    for (const row of rows) {
      statements.push(env.DB.prepare(sql).bind(...row));
    }

    const results = await env.DB.batch(statements);
    return Response.json({ success: true, result: results });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
