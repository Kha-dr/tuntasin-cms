// Which questions and pakets users' tryout history depends on. A paket is used when a
// session has its id_jenis; a question when its id is in a session's daftar_soal
// (a JSON array of ids). Used rows must stay in D1: results and reviews read them.

const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const clean = (ids) => Array.from(new Set((ids || []).map((x) => String(x).trim()).filter(Boolean)));

export async function usedBlueprintIds(db, ids) {
  const used = new Set();
  for (const part of chunks(clean(ids), 80)) {
    const marks = part.map(() => "?").join(", ");
    const rows = (await db.prepare(`SELECT DISTINCT id_jenis FROM t_riwayat_tryout WHERE id_jenis IN (${marks})`).bind(...part).all()).results || [];
    rows.forEach((r) => used.add(String(r.id_jenis)));
  }
  return [...used];
}

export async function usedSoalIds(db, ids) {
  const used = new Set();
  for (const part of chunks(clean(ids), 80)) {
    const marks = part.map(() => "?").join(", ");
    const rows =
      (
        await db
          .prepare(
            `SELECT DISTINCT CAST(j.value AS TEXT) AS id
             FROM t_riwayat_tryout t, json_each(t.daftar_soal) j
             WHERE json_valid(t.daftar_soal) AND CAST(j.value AS TEXT) IN (${marks})`,
          )
          .bind(...part)
          .all()
      ).results || [];
    rows.forEach((r) => used.add(String(r.id)));
  }
  return [...used];
}

export const usedIds = (db, table, ids) =>
  table === "t_blueprint_ujian" ? usedBlueprintIds(db, ids) : table === "t_bank_soal" ? usedSoalIds(db, ids) : Promise.resolve([]);
