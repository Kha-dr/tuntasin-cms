// One ticket pipeline for both ways in: email to help@tuntasin.site (source EMAIL) and
// the CMS Support form (source CMS). It reads the user's state from D1 and mails a
// context card to the EMAIL_ROUTES addresses for its tag (docs/OPS_AUTOMATION.md, section 4B).
import { sendAdminEmail } from "./adminMailer.js";

export const SUPPORT_TAGS = ["PEMBAYARAN", "HAPUS-AKUN", "ERROR", "UMUM"];

const WIB = { timeZone: "Asia/Jakarta" };
export function fmtWib(value) {
  const ms = Date.parse(String(value || ""));
  if (Number.isNaN(ms)) return value ? String(value) : "-";
  const d = new Date(ms);
  const date = d.toLocaleDateString("id-ID", { ...WIB, day: "2-digit", month: "short", year: "numeric" });
  const time = d.toLocaleTimeString("id-ID", { ...WIB, hour: "2-digit", minute: "2-digit", hour12: false }).replace(".", ":");
  return `${date} ${time} WIB`;
}
const rupiah = (n) => `Rp${Number(n || 0).toLocaleString("id-ID")}`;

/** Account, orders, last sessions and device count for one email (all optional). */
export async function enrichSupportContext(db, { email, orderId, errorId } = {}) {
  const ctx = { email: email || null, errorId: errorId || null, user: null, order: null, orders: [], sessions: [], devices: 0, deviceList: [], deviceLog: [], logins: [] };
  if (orderId) {
    ctx.order = await db
      .prepare("SELECT order_id, email, paket, nominal, status, created_at FROM t_log_transaksi WHERE order_id = ?")
      .bind(orderId)
      .first();
    // Only an order id given: look up the account that placed it.
    if (!email && ctx.order && ctx.order.email) email = ctx.email = ctx.order.email;
  }
  if (email) {
    ctx.user = await db
      .prepare("SELECT email, sisa_kuota, batas_waktu, dibekukan FROM t_users WHERE email = ?")
      .bind(email)
      .first();
    const orders = await db
      .prepare("SELECT order_id, paket, nominal, status, created_at FROM t_log_transaksi WHERE email = ? ORDER BY created_at DESC LIMIT 5")
      .bind(email)
      .all();
    ctx.orders = orders.results || [];
    const sessions = await db
      .prepare("SELECT id_sesi, id_jenis, status_tryout, timestamp FROM t_riwayat_tryout WHERE email = ? ORDER BY timestamp DESC LIMIT 5")
      .bind(email)
      .all();
    ctx.sessions = sessions.results || [];
    ctx.deviceList =
      (await db.prepare("SELECT device_id, label, dibuat, terakhir FROM t_user_perangkat WHERE email = ? ORDER BY terakhir DESC").bind(email).all())
        .results || [];
    ctx.devices = ctx.deviceList.length;
    // Device events (registered, refused, removed) and login sessions; the login token itself is never read.
    ctx.deviceLog =
      (await db.prepare("SELECT device_id, aksi, hari, waktu FROM t_log_perangkat WHERE email = ? ORDER BY waktu DESC LIMIT 15").bind(email).all())
        .results || [];
    ctx.logins =
      (await db.prepare("SELECT dibuat, terakhir FROM t_user_sesi WHERE email = ? ORDER BY terakhir DESC LIMIT 5").bind(email).all()).results || [];
  }
  return ctx;
}

/** The email for ADMIN_EMAILS: subject + plain text, section 4B of the ops doc. */
export function formatSupportTicket(ticket, ctx) {
  const source = ticket.source === "EMAIL" ? "EMAIL" : "CMS";
  const tag = SUPPORT_TAGS.includes(ticket.tag) ? ticket.tag : "UMUM";
  const ref = ticket.orderId || (ticket.errorId ? `#ERR_${ticket.errorId}` : "");
  const who = ticket.email || "(email tidak diketahui)";
  const subject = `[TUNTASIN][TIKET][${source}][${tag}]${ref ? ` ${ref}` : ""} — ${who}`;

  const u = ctx.user;
  const profil = u
    ? `Kuota ${Number(u.sisa_kuota || 0)} | Akses: ${u.batas_waktu ? `s.d. ${fmtWib(u.batas_waktu)}` : "-"} | Status akun: ${u.dibekukan ? "Dibekukan" : "Aktif"} | Perangkat: ${ctx.devices}`
    : "Akun tidak ditemukan di D1";
  const o = ctx.order || (ctx.orders && ctx.orders[0]);
  const order = o ? `${o.order_id} | Paket: ${o.paket || "-"} | ${rupiah(o.nominal)} | Status: ${o.status || "-"} | ${fmtWib(o.created_at)}` : "-";
  const s = ctx.sessions && ctx.sessions[0];
  const sesi = s ? `${s.id_sesi} (${s.status_tryout || "-"}, ${s.id_jenis || "-"}, ${fmtWib(s.timestamp)})` : "-";

  const lines = [
    `Sumber   : ${source}${source === "EMAIL" ? " (email asli & lampiran diteruskan terpisah)" : ""}${ticket.errorId ? ` | Ref: #ERR_${ticket.errorId}` : ""}`,
    `Pengirim : ${who}`,
    ticket.targetEmail ? `Tujuan   : ${ticket.targetEmail}` : "",
    `Profil D1: ${profil}`,
    `Order D1 : ${order}`,
    ctx.orders && ctx.orders.length > 1 ? `Order lain: ${ctx.orders.slice(1).map((x) => `${x.order_id} (${x.status})`).join(", ")}` : "",
    `Sesi Akhir: ${sesi}`,
    ticket.promoCode ? `Kode Promo: ${ticket.promoCode}` : "",
    ticket.pageUrl ? `Halaman  : ${ticket.pageUrl}` : "",
    `Isi Pesan: ${ticket.notes ? `"${ticket.notes}"` : "-"}`,
  ].filter(Boolean);
  return { subject, text: lines.join("\n") };
}

/** Enriches, formats and mails one ticket. dryRun: return the card without mailing. */
export async function submitSupportTicket(env, ticket, { dryRun = false } = {}) {
  const context = await enrichSupportContext(env.DB, ticket);
  const mail = formatSupportTicket(ticket, context);
  const delivery = dryRun ? { sent: 0, failed: 0, skipped: true, dryRun: true } : await sendAdminEmail(env, mail, SUPPORT_TAGS.includes(ticket.tag) ? ticket.tag : "UMUM");
  return { subject: mail.subject, text: mail.text, context, delivery };
}
