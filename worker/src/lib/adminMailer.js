// Sends plain-text notifications to every address in ADMIN_EMAILS (comma separated)
// through the Cloudflare send_email binding `EMAIL`. Each address must be a verified
// destination in Cloudflare Email Routing. When the binding or the list is missing
// (local runs, tests, not set up yet) it does nothing and says so; it never throws.

const DEFAULT_FROM = "noreply@tuntasin.site";

export function adminEmails(env) {
  return String(env?.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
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
export async function sendAdminEmail(env, { subject, text }) {
  const to = adminEmails(env);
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
