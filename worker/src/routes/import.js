import { usedBlueprintIds } from "../lib/usage.js";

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
      "t_insight_rules",
      "t_archetype_rules",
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

    // Column names are interpolated into SQL, so only plain identifiers pass.
    if (
      !Array.isArray(headers) ||
      headers.length === 0 ||
      !headers.every((h) => typeof h === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(h))
    ) {
      return Response.json(
        { success: false, error: "Invalid column names" },
        { status: 400 },
      );
    }
    if (rows !== undefined && (!Array.isArray(rows) || rows.some((r) => !Array.isArray(r) || r.length !== headers.length))) {
      return Response.json(
        { success: false, error: "Each row must have one value per column" },
        { status: 400 },
      );
    }

    // Paket Tryout is sent whole ("replace"): a paket missing from the sheet is deleted
    // from D1. Refuse when tryout history uses it (results and reviews read it).
    if (action === "replace" && isFirstChunk && table === "t_blueprint_ujian") {
      const keyCol = headers.indexOf("id_jenis");
      const keep = new Set((rows || []).map((r) => String(r[keyCol]).trim()));
      const current = ((await env.DB.prepare("SELECT id_jenis FROM t_blueprint_ujian").all()).results || []).map((r) => String(r.id_jenis));
      const removed = current.filter((id) => !keep.has(id));
      const used = removed.length ? await usedBlueprintIds(env.DB, removed) : [];
      if (used.length) {
        return Response.json(
          { success: false, error: `Paket ${used.join(", ")} sudah dipakai di riwayat tryout, jadi tidak bisa dihapus. Kembalikan barisnya di sheet dan nonaktifkan saja.` },
          { status: 409 },
        );
      }
    }

    const statements = [];

    // Keep the previous version of this content table, so a bad export can be
    // undone for this table alone (restore steps in README) without rolling
    // back user data the way a whole-database Time Travel restore would.
    // Runs in the same batch, so the backup and the overwrite succeed together.
    if (isFirstChunk) {
      statements.push(env.DB.prepare(`DROP TABLE IF EXISTS bak_${table}`));
      statements.push(env.DB.prepare(`CREATE TABLE bak_${table} AS SELECT * FROM ${table}`));
    }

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
