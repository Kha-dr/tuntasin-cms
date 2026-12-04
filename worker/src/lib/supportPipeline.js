// One ticket pipeline for both ways in: email to help@tuntasin.site (source EMAIL) and
// the CMS Support form (source CMS). It reads the user's state from D1 and mails a
// context card to the EMAIL_ROUTES addresses for its tag (docs/OPS_AUTOMATION.md, section 4B).
import { sendAdminEmail } from "./adminMailer.js";
import { renderEmail, statusOrder } from "./emailLayout.js";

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

const AKSI = { daftar: "Perangkat didaftarkan", hapus: "Dihapus pemilik", tolak_mulai: "Ditolak saat mulai tryout", tolak_review: "Ditolak saat buka pembahasan", tolak_hapus: "Ditolak saat hapus perangkat", tolak_keluar: "Ditolak saat keluarkan perangkat lain" };
const TOPIC = { PEMBAYARAN: "pembayaran", "HAPUS-AKUN": "penghapusan akun", ERROR: "error di aplikasi", UMUM: "pertanyaan umum" };

/** The ticket email: a short natural summary, the user's message, then tables. */
export function formatSupportTicket(ticket, ctx) {
  const viaEmail = ticket.source === "EMAIL";
  const tag = SUPPORT_TAGS.includes(ticket.tag) ? ticket.tag : "UMUM";
  const who = ticket.email || "pengirim tanpa email";
  const ref = ticket.orderId || (ticket.errorId ? `#ERR_${ticket.errorId}` : "");
  const label = tag === "UMUM" ? "Umum" : tag === "HAPUS-AKUN" ? "Hapus akun" : tag[0] + tag.slice(1).toLowerCase();
  const subject = `[TuntasIn] ${label}: ${who}${ref ? ` (${ref})` : ""}`;

  const orig = ticket.original;
  const u = ctx.user;
  const orders = (ctx.order && !ctx.orders.some((x) => x.order_id === ctx.order.order_id) ? [ctx.order] : []).concat(ctx.orders || []);
  const mark = ticket.orderId ? orders.findIndex((x) => x.order_id === ticket.orderId) : -1;
  const extra = [
    ticket.errorId && ["Kode error", `#ERR_${ticket.errorId}`],
    ticket.targetEmail && ["Email tujuan", ticket.targetEmail],
    ticket.promoCode && ["Kode promo", ticket.promoCode],
    ticket.pageUrl && ["Halaman", ticket.pageUrl],
  ].filter(Boolean);

  const { text, html } = renderEmail([
    { p: `Ada laporan ${TOPIC[tag]} dari ${who}${viaEmail ? " lewat email. Isi emailnya ada di bawah, file aslinya (dengan lampiran) terlampir; tekan Balas untuk menjawab pengirim." : " lewat CMS."}` },
    ticket.notes && !orig && { quote: ticket.notes },
    extra.length && { pairs: extra },
    { h: "Akun" },
    u
      ? {
          pairs: [
            ["Status", u.dibekukan ? "Dibekukan" : "Aktif"],
            ["Sisa kuota", `${Number(u.sisa_kuota || 0)} tryout`],
            ["Akses sampai", u.batas_waktu ? fmtWib(u.batas_waktu) : "Tidak ada akses berjalan"],
            ["Perangkat", `${ctx.devices} terdaftar`],
          ],
        }
      : { p: "Email ini tidak punya akun di aplikasi." },
    orders.length && { h: "Transaksi terakhir" },
    orders.length && { table: { head: ["Order", "Paket", "Harga", "Status", "Waktu"], rows: orders.map((x) => [x.order_id, x.paket || "-", rupiah(x.nominal), statusOrder(x.status), fmtWib(x.created_at)]), mark } },
    u && { h: "Tryout terakhir" },
    u && (ctx.sessions.length ? { table: { head: ["Paket", "Status", "Waktu"], rows: ctx.sessions.map((x) => [x.id_jenis || "-", x.status_tryout || "-", fmtWib(x.timestamp)]) } } : { p: "Belum pernah tryout." }),
    u && { h: "Perangkat terdaftar" },
    u && (ctx.deviceList.length ? { table: { head: ["Perangkat", "Terdaftar", "Terakhir dipakai"], rows: ctx.deviceList.map((d) => [d.label || "Tanpa nama", fmtWib(d.dibuat), fmtWib(d.terakhir)]) } } : { p: "Belum ada perangkat terdaftar." }),
    u && ctx.deviceLog.length && { h: "Riwayat perangkat" },
    u && ctx.deviceLog.length && { table: { head: ["Waktu", "Kejadian"], rows: ctx.deviceLog.map((l) => [fmtWib(l.waktu), AKSI[l.aksi] || l.aksi]) } },
    u && ctx.logins.length && { h: "Login" },
    u && ctx.logins.length && { table: { head: ["Masuk", "Terakhir aktif"], rows: ctx.logins.map((l) => [fmtWib(l.dibuat), fmtWib(l.terakhir)]) } },
    { p: "Tindak lanjut: CMS → Support → Cek Akun, tempel email di atas." },
    orig && { h: "Email asli" },
    orig && {
      pairs: [
        ["Dari", orig.from || "-"],
        ["Subjek", orig.subject || "-"],
        ["Waktu", orig.date ? fmtWib(orig.date) : "-"],
        ...(orig.files && orig.files.length ? [["Lampiran", orig.files.join(", ")]] : []),
      ],
    },
    orig && { quote: orig.text || "(tanpa isi teks)" },
  ]);
  const attachments = orig && orig.raw ? [{ filename: "email-asli.eml", type: "message/rfc822", content: orig.raw }] : [];
  return { subject, text, html, replyTo: orig && orig.replyTo, attachments };
}

/** Enriches, formats and mails one ticket. dryRun: return the card without mailing. */
export async function submitSupportTicket(env, ticket, { dryRun = false } = {}) {
  const context = await enrichSupportContext(env.DB, ticket);
  const mail = formatSupportTicket(ticket, context);
  const delivery = dryRun ? { sent: 0, failed: 0, skipped: true, dryRun: true } : await sendAdminEmail(env, mail, SUPPORT_TAGS.includes(ticket.tag) ? ticket.tag : "UMUM");
  return { subject: mail.subject, text: mail.text, html: mail.html, context, delivery };
}
