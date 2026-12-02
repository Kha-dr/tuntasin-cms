// Daily [TUNTASIN][DIGEST] to EMAIL_ROUTES.DIGEST: question reports and payments of the last
// 24 hours, plus orders still PENDING after 1 hour (docs/OPS_AUTOMATION.md, 4B-2).
import { sendAdminEmail } from "../lib/adminMailer.js";
import { fmtWib } from "../lib/supportPipeline.js";
import { renderEmail } from "../lib/emailLayout.js";

const HOUR = 3_600_000;

export async function buildDailyDigest(db, { nowMs = Date.now() } = {}) {
  const since = new Date(nowMs - 24 * HOUR).toISOString();
  const pendingBefore = new Date(nowMs - HOUR).toISOString();

  const feedback = (
    await db
      .prepare(
        `SELECT f.id_soal, f.feedback, f.timestamp, b.kategori
         FROM t_feedback_soal f LEFT JOIN t_bank_soal b ON b.id = f.id_soal
         WHERE datetime(f.timestamp) >= datetime(?)
         ORDER BY f.timestamp DESC LIMIT 30`,
      )
      .bind(since)
      .all()
  ).results || [];

  const paid = await db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(nominal), 0) AS total FROM t_log_transaksi
       WHERE status = 'SUCCESS' AND datetime(COALESCE(updated_at, created_at)) >= datetime(?)`,
    )
    .bind(since)
    .first();

  const pending = (
    await db
      .prepare(
        `SELECT order_id, email, nominal, created_at FROM t_log_transaksi
         WHERE status = 'PENDING' AND datetime(created_at) <= datetime(?)
         ORDER BY created_at DESC LIMIT 20`,
      )
      .bind(pendingBefore)
      .all()
  ).results || [];

  const date = new Date(nowMs).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
  const subject = `[TuntasIn] Rekap harian ${date}`;
  const kat = (k) => (k ? String(k).split("/").filter(Boolean).slice(-2).join(" / ") : "-");
  const n = Number(paid?.n || 0);
  const rp = (v) => `Rp${Number(v || 0).toLocaleString("id-ID")}`;
  const { text, html } = renderEmail([
    { p: `Ringkasan 24 jam terakhir.` },
    { h: "Pembayaran" },
    { p: n ? `${n} pembayaran berhasil, total ${rp(paid.total)}.` : "Belum ada pembayaran berhasil." },
    pending.length && { p: `${pending.length} pembayaran masih menunggu lebih dari 1 jam. Cek lalu jalankan CMS → Support → Rekonsiliasi.` },
    pending.length && { table: { head: ["Order", "Email", "Harga", "Sejak"], rows: pending.map((x) => [x.order_id, x.email || "-", rp(x.nominal), fmtWib(x.created_at)]) } },
    { h: "Laporan soal" },
    feedback.length
      ? { table: { head: ["Soal", "Kategori", "Laporan"], rows: feedback.map((f) => [`#${f.id_soal}`, kat(f.kategori), String(f.feedback || "").replace(/\s+/g, " ").slice(0, 160)]) } }
      : { p: "Tidak ada laporan soal baru." },
  ]);
  return { subject, text, html, counts: { feedback: feedback.length, paid: n, pending: pending.length } };
}

export async function runDailyDigest(env, { nowMs } = {}) {
  const digest = await buildDailyDigest(env.DB, { nowMs });
  // Nothing new and nothing stuck: no email.
  const c = digest.counts;
  if (!c.feedback && !c.paid && !c.pending) return { ...digest, delivery: { sent: 0, failed: 0, skipped: true, empty: true } };
  const delivery = await sendAdminEmail(env, digest, "DIGEST");
  return { ...digest, delivery };
}
