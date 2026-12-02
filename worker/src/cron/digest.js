// Daily [TUNTASIN][DIGEST] to EMAIL_ROUTES.DIGEST: question reports and payments of the last
// 24 hours, plus orders still PENDING after 1 hour (docs/OPS_AUTOMATION.md, 4B-2).
import { sendAdminEmail } from "../lib/adminMailer.js";
import { fmtWib } from "../lib/supportPipeline.js";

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
  const subject = `[TUNTASIN][DIGEST] Rekap Harian ${date}`;
  const kat = (k) => (k ? String(k).split("/").filter(Boolean).slice(-2).join("/") : "-");
  const lines = [
    `• Pembayaran (24j) : ${Number(paid?.n || 0)} SUCCESS (Rp${Number(paid?.total || 0).toLocaleString("id-ID")}) | ${pending.length} PENDING > 1j${pending.length ? ` (${pending.map((p) => p.order_id).join(", ")})` : ""}`,
    `• Feedback Soal Baru (${feedback.length})${feedback.length ? ":" : ""}`,
    ...feedback.map((f, i) => `  ${i + 1}) Soal #${f.id_soal} (${kat(f.kategori)}) — "${String(f.feedback || "").replace(/\s+/g, " ").slice(0, 120)}"`),
  ];
  if (pending.length) {
    lines.push("", "PENDING > 1 jam (cek lalu klik Rekonsiliasi Pembayaran Pending di CMS → Support):");
    pending.forEach((p) => lines.push(`  - ${p.order_id} | ${p.email || "-"} | Rp${Number(p.nominal || 0).toLocaleString("id-ID")} | ${fmtWib(p.created_at)}`));
  }
  return { subject, text: lines.join("\n"), counts: { feedback: feedback.length, paid: Number(paid?.n || 0), pending: pending.length } };
}

export async function runDailyDigest(env, { nowMs } = {}) {
  const digest = await buildDailyDigest(env.DB, { nowMs });
  // Nothing new and nothing stuck: no email.
  const c = digest.counts;
  if (!c.feedback && !c.paid && !c.pending) return { ...digest, delivery: { sent: 0, failed: 0, skipped: true, empty: true } };
  const delivery = await sendAdminEmail(env, digest, "DIGEST");
  return { ...digest, delivery };
}
