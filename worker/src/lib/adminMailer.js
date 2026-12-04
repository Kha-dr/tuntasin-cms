// Sends notifications through the Cloudflare send_email binding `EMAIL`.
// ADMIN_EMAILS (secret) is the address list: a JSON array or comma separated, e.g.
//   ["a@x.com","b@x.com","c@x.com"]
// EMAIL_ROUTES (wrangler.toml [vars]) says who gets what by position in that list:
//   key = ticket tag or DIGEST, value = array of indexes, e.g. ERROR = [2].
// A missing key uses UMUM; without EMAIL_ROUTES everyone gets everything.
// So no address is in the repo. Each must be a verified Email Routing destination.
// Never throws.

const DEFAULT_FROM = "noreply@tuntasin.site";
const CRLF = "\r\n";

const parse = (v) => {
  if (v == null || typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return v; }
};
const isEmail = (s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

/** Addresses for one key (a ticket tag such as PEMBAYARAN, or DIGEST). */
export function adminEmails(env, key = "UMUM") {
  const raw = parse(env?.ADMIN_EMAILS);
  const all = (Array.isArray(raw) ? raw : String(raw || "").split(",")).map((s) => String(s).trim());
  const routes = parse(env?.EMAIL_ROUTES);
  if (!routes || typeof routes !== "object") return all.filter(isEmail);
  const idx = routes[String(key).toUpperCase()] ?? routes.UMUM ?? [];
  return [...new Set(idx.map((i) => all[i]).filter((s) => s && isEmail(s)))];
}

const encodeHeader = (s) =>
  /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(s)))}?=`;

const bytesB64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return (btoa(bin).match(/.{1,76}/g) || []).join(CRLF);
};
const b64 = (s) => bytesB64(new TextEncoder().encode(s));

/**
 * A minimal RFC 5322 message: plain text, plus an HTML alternative when given.
 * attachments: [{ filename, type, content: Uint8Array }] (e.g. the user's original email).
 */
export function buildMime({ from, to, subject, text, html, messageId, replyTo, attachments = [] }) {
  const head = [
    `From: TuntasIn <${from}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Message-ID: <${messageId}@tuntasin.site>`,
    `Date: ${new Date().toUTCString()}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    "MIME-Version: 1.0",
  ];
  const part = (type, body) => [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: base64", "", b64(body)];
  const alt = `tt-${messageId}`;
  const body = html
    ? [`Content-Type: multipart/alternative; boundary="${alt}"`, "", `--${alt}`, ...part("text/plain", text), `--${alt}`, ...part("text/html", html), `--${alt}--`]
    : part("text/plain", text);
  if (!attachments.length) return [...head, ...body, ""].join(CRLF);
  const mix = `tm-${messageId}`;
  const files = attachments.flatMap((a) => [
    `--${mix}`,
    `Content-Type: ${a.type || "application/octet-stream"}; name="${a.filename}"`,
    `Content-Disposition: attachment; filename="${a.filename}"`,
    "Content-Transfer-Encoding: base64",
    "",
    bytesB64(a.content),
  ]);
  return [...head, `Content-Type: multipart/mixed; boundary="${mix}"`, "", `--${mix}`, ...body, ...files, `--${mix}--`, ""].join(CRLF);
}

// The Workers runtime provides EmailMessage; elsewhere (tests) a plain object is enough.
async function makeMessage(from, to, raw) {
  try {
    const { EmailMessage } = await import("cloudflare:email");
    return new EmailMessage(from, to, raw);
  } catch {
    return { from, to, raw };
  }
}

/** Returns { sent, failed, skipped } and never throws. */
export async function sendAdminEmail(env, { subject, text, html, replyTo, attachments }, key = "UMUM") {
  const to = adminEmails(env, key);
  if (!env?.EMAIL || typeof env.EMAIL.send !== "function" || !to.length) {
    return { sent: 0, failed: 0, skipped: true };
  }
  const from = env.MAIL_FROM || DEFAULT_FROM;
  let sent = 0;
  let failed = 0;
  for (const addr of to) {
    try {
      const raw = buildMime({ from, to: addr, subject, text, html, replyTo, attachments, messageId: crypto.randomUUID() });
      await env.EMAIL.send(await makeMessage(from, addr, raw));
      sent++;
    } catch (e) {
      failed++;
      console.error(`admin email to ${addr} failed: ${e && e.message}`);
    }
  }
  return { sent, failed, skipped: false };
}
