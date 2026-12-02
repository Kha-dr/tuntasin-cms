// Deleting questions and pakets from D1, only while no tryout history uses them.
//   POST /usage          { table, ids } -> { used: [...] }  (read-only)
//   POST /delete-unused  { table, ids } -> deletes the unused ones, { deleted: [...], used: [...] }
import { usedIds } from "../lib/usage.js";

const KEY = { t_bank_soal: "id", t_blueprint_ujian: "id_jenis" };

export async function handleContent(request, env, path) {
  try {
    const { table, ids } = await request.json();
    if (!KEY[table]) return Response.json({ success: false, error: "Only t_bank_soal and t_blueprint_ujian" }, { status: 400 });
    if (!Array.isArray(ids) || !ids.length) return Response.json({ success: false, error: "ids is required" }, { status: 400 });
    const list = ids.map((x) => String(x).trim()).filter(Boolean);
    const used = await usedIds(env.DB, table, list);
    if (path === "/usage") return Response.json({ success: true, result: { used } });

    const free = list.filter((id) => !used.includes(id));
    const deleted = [];
    for (const id of free) {
      const res = await env.DB.prepare(`DELETE FROM ${table} WHERE CAST(${KEY[table]} AS TEXT) = ?`).bind(id).run();
      if (res.meta.changes) deleted.push(id);
    }
    return Response.json({ success: true, result: { deleted, used } });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
