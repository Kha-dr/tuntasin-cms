// Sends plain-text notifications through the Cloudflare send_email binding `EMAIL`.
// ADMIN_EMAILS (secret) is the address list: a JSON array or comma separated, e.g.
//   ["a@x.com","b@x.com","c@x.com"]
// EMAIL_ROUTES (wrangler.toml [vars]) says who gets what by position in that list:
//   key = ticket tag or DIGEST, value = array of indexes, e.g. ERROR = [2].
// A missing key uses UMUM; without EMAIL_ROUTES everyone gets everything.
// So no address is in the repo. Each must be a verified Email Routing destination.
// Never throws.

const DEFAULT_FROM = "noreply@tuntasin.site";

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

/** A minimal RFC 5322 message: one UTF-8 text part. */
export function buildMime({ from, to, subject, text, messageId }) {
  const body = btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/.{1,76}/g, "$&\r\n");
  return [
    `From: TuntasIn <${from}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    `Message-ID: <${messageId}@tuntasin.site>`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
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
export async function sendAdminEmail(env, { subject, text }, key = "UMUM") {
  const to = adminEmails(env, key);
  if (!env?.EMAIL || typeof env.EMAIL.send !== "function" || !to.length) {
    return { sent: 0, failed: 0, skipped: true };
  }
  const from = env.MAIL_FROM || DEFAULT_FROM;
  let sent = 0;
  let failed = 0;
  for (const addr of to) {
    try {
      const raw = buildMime({ from, to: addr, subject, text, messageId: crypto.randomUUID() });
      await env.EMAIL.send(await makeMessage(from, addr, raw));
      sent++;
    } catch (e) {
      failed++;
      console.error(`admin email to ${addr} failed: ${e && e.message}`);
    }
  }
  return { sent, failed, skipped: false };
}
