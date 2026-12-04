// Email Worker for help@tuntasin.site: mails one ticket card per email (D1 context plus the
// original, attached) to the EMAIL_ROUTES addresses for its tag. Emails that do not follow an app template become [UMUM].
import PostalMime from "postal-mime";
import { adminEmails } from "../lib/adminMailer.js";
import { submitSupportTicket } from "../lib/supportPipeline.js";

const EMAIL_RE = /[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+/;

/** "Label: value" from the template body (first match, case-insensitive). */
function field(body, labels) {
  for (const label of labels) {
    const re = new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}\\s*:\\s*(.*)$`, "im");
    const m = body.match(re);
    if (m && m[1].trim()) return m[1].trim();
  }
  return "";
}

/** Reads the ticket fields from one email. Pure, so the tests can call it directly. */
export function parseTicketEmail({ from, subject, text }) {
  const subj = String(subject || "");
  const body = String(text || "");
  const all = `${subj}\n${body}`;

  let tag = "UMUM";
  const bracket = subj.match(/\[(PEMBAYARAN|HAPUS-AKUN|ERROR)\]/i);
  if (bracket) tag = bracket[1].toUpperCase();
  else if (/Permohonan Penghapusan Akun TuntasIn/i.test(subj)) tag = "HAPUS-AKUN";

  const pickEmail = (v) => ((v || "").match(EMAIL_RE) || [""])[0].toLowerCase();
  const sender = pickEmail(from);
  const email =
    pickEmail(field(body, ["Email Akun yang Dihapus", "Email Akun", "Email Asal (yang ada kuota/pembelian)", "Email Asal"])) || sender;
  const targetEmail = pickEmail(field(body, ["Email Google Tujuan", "Email Tujuan"]));
  const orderId = (all.match(/ORD-[A-Za-z0-9][A-Za-z0-9-]*/) || [""])[0];
  const err = all.match(/#?ERR_([A-Za-z0-9]{4,16})/) || body.match(/Kode Referensi\s*:\s*#?([A-Za-z0-9]{4,16})/i);
  const errorId = err ? err[1] : "";
  const promoCode = field(body, ["Kode Promo / Referral", "Kode Promo"]);
  const pageUrl = field(body, ["Halaman"]);
  const notes = field(body, ["Kendala", "Keterangan", "Kronologi singkat", "Detail kendala", "Alasan (opsional)", "Alasan"]) || body.trim();
  return { tag, email, sender, targetEmail, orderId, errorId, promoCode, pageUrl, notes: notes.slice(0, 2000) };
}

/** SENDER_ROUTES maps a sender domain (and its subdomains) to an EMAIL_ROUTES key, e.g. duitku.com -> DUITKU. */
export function partnerTag(env, senders) {
  let map = env?.SENDER_ROUTES;
  if (typeof map === "string") try { map = JSON.parse(map); } catch { map = null; }
  if (!map || typeof map !== "object") return "";
  for (const s of senders) {
    const domain = (String(s || "").match(/@([^\s>"]+)/) || [])[1]?.toLowerCase();
    if (!domain) continue;
    for (const [d, key] of Object.entries(map)) {
      const dd = d.toLowerCase();
      if (domain === dd || domain.endsWith(`.${dd}`)) return String(key).toUpperCase();
    }
  }
  return "";
}

const forwardAll = async (message, env, tag) => {
  for (const addr of adminEmails(env, tag)) {
    try {
      await message.forward(addr);
    } catch (e) {
      console.error(`forward to ${addr} failed: ${e && e.message}`);
    }
  }
};

// One email per report: the ticket card carries the original text, the original .eml
// attached (with its attachments) and Reply-To the sender. Partner mail is forwarded as is.
export async function handleInboundEmail(message, env) {
  const partner = partnerTag(env, [message.from, message.headers?.get?.("from")]);
  if (partner) {
    await forwardAll(message, env, partner);
    return { partner, forwarded: true };
  }
  try {
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    const parsed = await PostalMime.parse(raw);
    const fromAddr = (parsed.from && parsed.from.address) || message.from;
    const subject = parsed.subject || message.headers?.get?.("subject") || "";
    const ticket = parseTicketEmail({ from: fromAddr, subject, text: parsed.text || "" });
    const original = {
      from: parsed.from && parsed.from.name ? `${parsed.from.name} <${fromAddr}>` : fromAddr,
      replyTo: (parsed.replyTo && parsed.replyTo[0] && parsed.replyTo[0].address) || fromAddr,
      subject,
      date: parsed.date,
      text: String(parsed.text || "").trim().slice(0, 20000),
      files: (parsed.attachments || []).map((a) => a.filename).filter(Boolean),
      raw,
    };
    const out = await submitSupportTicket(env, { ...ticket, source: "EMAIL", original });
    if (out.delivery && !out.delivery.sent && !out.delivery.skipped) throw new Error("ticket card not delivered");
    return out;
  } catch (e) {
    // No card went out: forward the original so the report is not lost.
    console.error(`inbound ticket failed, forwarding instead: ${e && e.message}`);
    const subject = String(message.headers?.get?.("subject") || "");
    await forwardAll(message, env, parseTicketEmail({ from: message.from, subject, text: "" }).tag);
    return null;
  }
}
