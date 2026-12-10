// Daily [TUNTASIN][DIGEST] to EMAIL_ROUTES.DIGEST: auto-reconciles stale PENDING orders
// (Stage 1 only, no D1 pruning), then summarizes question reports and payments of the last
// 24 hours, plus any orders still PENDING after 1 hour or AMOUNT_MISMATCH.
import { sendAdminEmail } from "../lib/adminMailer.js";
import { fmtWib } from "../lib/supportPipeline.js";
import { renderEmail } from "../lib/emailLayout.js";
import { runPendingReconcile } from "./housekeeping.js";

const HOUR = 3_600_000;

function formatReconcileSummary(r) {
  const checked = Number(r?.checked || 0);
  const activated = Number(r?.activated || 0);
  const expired = Number(r?.expired || 0);
  const mismatches = Number(r?.mismatches || 0);
  const stillPending = Number(r?.stillPending || 0);
  const skippedOffline = Number(r?.skippedOffline || 0);
  const errors = Number(r?.errors || 0);
  const parts = [
    `${checked} diperiksa`,
    `${activated} aktif/lunas`,
    `${expired} kedaluwarsa`,
  ];
  if (stillPending) parts.push(`${stillPending} masih pending`);
  if (mismatches) parts.push(`${mismatches} selisih nominal`);
  if (skippedOffline) parts.push(`${skippedOffline} dilewati (gateway)`);
  if (errors) parts.push(`${errors} error`);
  return `Rekonsiliasi otomatis dijalankan: ${parts.join(", ")}.`;
}

export async function buildDailyDigest(db, { nowMs = Date.now(), reconcileSummary = null, reconcileError = null } = {}) {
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

  const mismatches = (
    await db
      .prepare(
        `SELECT order_id, email, nominal, COALESCE(updated_at, created_at) AS waktu
         FROM t_log_transaksi
         WHERE status = 'AMOUNT_MISMATCH'
         ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 20`,
      )
      .all()
  ).results || [];

  const date = new Date(nowMs).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
  const subject = `[TuntasIn] Rekap harian ${date}`;
  const kat = (k) => (k ? String(k).split("/").filter(Boolean).slice(-2).join(" / ") : "-");
  const n = Number(paid?.n || 0);
  const rp = (v) => `Rp${Number(v || 0).toLocaleString("id-ID")}`;

  const reconcileBlocks = [];
  if (reconcileError) {
    reconcileBlocks.push({
      p: `Rekonsiliasi otomatis gagal (${reconcileError}). Perlu cek manual di CMS → Support → Rekonsiliasi.`,
    });
    if (pending.length) {
      reconcileBlocks.push({ p: `${pending.length} pembayaran masih menunggu lebih dari 1 jam.` });
    }
  } else if (reconcileSummary) {
    reconcileBlocks.push({ p: formatReconcileSummary(reconcileSummary) });
    if (pending.length) {
      reconcileBlocks.push({
        p: `${pending.length} pembayaran masih menunggu setelah rekonsiliasi otomatis. Periksa di Duitku atau jalankan ulang CMS → Support → Rekonsiliasi.`,
      });
    }
  } else if (pending.length) {
    reconcileBlocks.push({
      p: `${pending.length} pembayaran masih menunggu lebih dari 1 jam. Cek lalu jalankan CMS → Support → Rekonsiliasi.`,
    });
  }

  const { text, html } = renderEmail([
    { p: `Ringkasan 24 jam terakhir.` },
    { h: "Pembayaran" },
    { p: n ? `${n} pembayaran berhasil, total ${rp(paid.total)}.` : "Belum ada pembayaran berhasil." },
    ...reconcileBlocks,
    pending.length && { table: { head: ["Order", "Email", "Harga", "Sejak"], rows: pending.map((x) => [x.order_id, x.email || "-", rp(x.nominal), fmtWib(x.created_at)]) } },
    mismatches.length && { p: `${mismatches.length} pembayaran tercatat selisih nominal (AMOUNT_MISMATCH) dan perlu pemeriksaan manual.` },
    mismatches.length && { table: { head: ["Order", "Email", "Harga", "Waktu"], rows: mismatches.map((x) => [x.order_id, x.email || "-", rp(x.nominal), fmtWib(x.waktu)]) } },
    { h: "Laporan soal" },
    feedback.length
      ? { table: { head: ["Soal", "Kategori", "Laporan"], rows: feedback.map((f) => [`#${f.id_soal}`, kat(f.kategori), String(f.feedback || "").replace(/\s+/g, " ").slice(0, 160)]) } }
      : { p: "Tidak ada laporan soal baru." },
  ]);

  return {
    subject,
    text,
    html,
    counts: { feedback: feedback.length, paid: n, pending: pending.length },
    ...(mismatches.length ? { mismatches: mismatches.length } : {}),
  };
}

export async function runDailyDigest(env, { nowMs = Date.now(), reconcileFn = runPendingReconcile, fetcher } = {}) {
  const pendingBefore = new Date(nowMs - HOUR).toISOString();
  const staleRow = await env.DB
    .prepare(
      `SELECT COUNT(*) AS n FROM t_log_transaksi
       WHERE status = 'PENDING' AND datetime(created_at) <= datetime(?)`,
    )
    .bind(pendingBefore)
    .first();
  const stalePendingBefore = Number(staleRow?.n || 0);

  let reconcileSummary = null;
  let reconcileError = null;
  if (stalePendingBefore > 0) {
    try {
      const res = await reconcileFn(env, { nowMs, ...(fetcher ? { fetcher } : {}) });
      reconcileSummary = res?.reconcile ?? res ?? null;
    } catch (e) {
      reconcileError = e?.message || String(e);
    }
  }

  const digest = await buildDailyDigest(env.DB, { nowMs, reconcileSummary, reconcileError });
  const c = digest.counts;
  const hasReconcileActivity = Boolean(
    reconcileError ||
    (reconcileSummary && (
      Number(reconcileSummary.checked || 0) > 0 ||
      Number(reconcileSummary.activated || 0) > 0 ||
      Number(reconcileSummary.expired || 0) > 0 ||
      Number(reconcileSummary.mismatches || 0) > 0 ||
      Number(reconcileSummary.errors || 0) > 0 ||
      Number(reconcileSummary.skippedOffline || 0) > 0
    )),
  );
  // Nothing new, nothing stuck, and no auto-reconcile activity: no email.
  if (!c.feedback && !c.paid && !c.pending && !digest.mismatches && !hasReconcileActivity) {
    return { ...digest, reconcile: reconcileSummary, reconcileError, delivery: { sent: 0, failed: 0, skipped: true, empty: true } };
  }
  const delivery = await sendAdminEmail(env, digest, "DIGEST");
  return { ...digest, reconcile: reconcileSummary, reconcileError, delivery };
}
