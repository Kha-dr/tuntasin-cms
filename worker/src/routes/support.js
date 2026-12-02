// Support actions from the CMS (Support dialog). Every route sits behind verifyAccess
// in index.js, like the other sheet routes.
//   POST /support/intake      reads the account's D1 context (Cek Akun); never sends email
//   POST /support/compensate  add quota and/or access time (non-stacking), idempotent per order + reason
import { SUPPORT_TAGS, submitSupportTicket } from "../lib/supportPipeline.js";

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const json = (body, status = 200) => Response.json(body, { status });
const bad = (error) => json({ success: false, error }, 400);
const text = (v, max) => (v === undefined || v === null ? "" : String(v).trim().slice(0, max));
const isEmail = (v) => typeof v === "string" && EMAIL_RE.test(v.trim());

export async function handleSupport(request, env, path) {
  let body;
  try {
    body = await request.json();
  } catch {
    return bad("Body harus JSON.");
  }
  try {
    if (path === "/support/intake") return await intake(env, body || {});
    if (path === "/support/compensate") return await compensate(env, body || {});
    return json({ success: false, error: "Not Found" }, 404);
  } catch (e) {
    return json({ success: false, error: e.message }, 500);
  }
}

/** The standard ticket fields (same as the app's mailto templates), cleaned. */
export function readTicketFields(b) {
  const errorId = text(b.errorId, 40).replace(/^#?(ERR_)?/i, "");
  return {
    tag: SUPPORT_TAGS.includes(b.tag) ? b.tag : "UMUM",
    email: text(b.email, 200).toLowerCase(),
    targetEmail: text(b.targetEmail, 200).toLowerCase(),
    orderId: text(b.orderId, 80),
    errorId,
    promoCode: text(b.promoCode, 60),
    pageUrl: text(b.pageUrl, 500),
    notes: text(b.notes, 4000),
  };
}

async function intake(env, b) {
  const t = readTicketFields(b);
  if (!t.email && !t.orderId) return bad("Isi email akun atau Order ID.");
  if (t.email && !isEmail(t.email)) return bad("Email akun tidak valid.");
  if (t.targetEmail && !isEmail(t.targetEmail)) return bad("Email tujuan tidak valid.");
  if (t.errorId && !/^[A-Za-z0-9]{4,16}$/.test(t.errorId)) return bad("Kode referensi error tidak valid.");
  // Cek Akun only reads: the CMS sends no email.
  const result = await submitSupportTicket(env, { ...t, source: "CMS" }, { dryRun: true });
  return json({ success: true, result });
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
const nonNegInt = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));

/** Reads data_callback as an object (the app stores JSON; anything else is kept under raw). */
function callbackObject(raw) {
  if (raw === null || raw === undefined || raw === "") return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : { raw: v };
  } catch {
    return { raw };
  }
}

async function compensate(env, b) {
  const email = text(b.email, 200).toLowerCase();
  const addQuota = nonNegInt(b.addQuota);
  const addDays = nonNegInt(b.addDays);
  const addHours = nonNegInt(b.addHours);
  const reason = text(b.reason, 500);
  const orderId = text(b.orderId, 80);
  if (!isEmail(email)) return bad("Email akun tidak valid.");
  for (const [name, v] of [["Kuota", addQuota], ["Hari", addDays], ["Jam", addHours]]) {
    if (!Number.isInteger(v) || v < 0) return bad(`${name} harus angka bulat 0 atau lebih.`);
  }
  if (addQuota + addDays + addHours === 0) return bad("Isi minimal satu: kuota, hari, atau jam.");
  if (!reason) return bad("Alasan wajib diisi.");

  const user = await env.DB.prepare("SELECT email, sisa_kuota, batas_waktu FROM t_users WHERE email = ?").bind(email).first();
  if (!user) return json({ success: false, error: "Akun tidak ditemukan." }, 404);

  const now = Date.now();
  const entry = { type: "kompensasi", email, addQuota, addDays, addHours, reason, at: new Date(now).toISOString() };

  // With an order: the marker in data_callback makes the same order + reason run once.
  // Compare-and-set on the old value, so two clicks at once cannot both pass.
  if (orderId) {
    const tx = await env.DB.prepare("SELECT data_callback FROM t_log_transaksi WHERE order_id = ?").bind(orderId).first();
    if (!tx) return json({ success: false, error: "Order tidak ditemukan." }, 404);
    const cb = callbackObject(tx.data_callback);
    const key = `kompensasi:${email}:${reason.toLowerCase()}`;
    const support = Array.isArray(cb.support) ? cb.support : [];
    if (support.some((s) => s && s.key === key)) {
      return json({ success: false, error: "Kompensasi dengan order dan alasan yang sama sudah pernah diberikan." }, 409);
    }
    const next = JSON.stringify({ ...cb, support: support.concat([{ ...entry, key }]) });
    const claim = await env.DB.prepare(
      "UPDATE t_log_transaksi SET data_callback = ?, updated_at = ? WHERE order_id = ? AND data_callback IS ?",
    )
      .bind(next, new Date(now).toISOString(), orderId, tx.data_callback ?? null)
      .run();
    if (!claim.meta.changes) return json({ success: false, error: "Order sedang diubah. Coba lagi." }, 409);
  }

  // Non-stacking: the new end is the later of the current end and now + the added time.
  const durationMs = addDays * DAY + addHours * HOUR;
  const existingMs = Date.parse(user.batas_waktu || "");
  let batas = user.batas_waktu || null;
  if (durationMs > 0) {
    const endMs = Math.max(Number.isNaN(existingMs) ? 0 : existingMs, now + durationMs);
    batas = new Date(endMs).toISOString();
  }
  await env.DB.prepare("UPDATE t_users SET sisa_kuota = COALESCE(sisa_kuota, 0) + ?, batas_waktu = ? WHERE email = ?")
    .bind(addQuota, batas, email)
    .run();
  return json({
    success: true,
    result: { email, sisa_kuota: Number(user.sisa_kuota || 0) + addQuota, batas_waktu: batas, orderId: orderId || null },
  });
}
