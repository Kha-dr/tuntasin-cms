// Verifies the Cloudflare Access JWT (Cf-Access-Jwt-Assertion) so the Worker
// refuses requests that did not pass the Access login, even if the Access
// policy is removed or the Worker is reachable on an uncovered hostname.

let jwksCache = { keys: [], fetchedAt: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;

const b64urlToBytes = (s) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};
const b64urlToJson = (s) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

async function getKey(teamDomain, kid) {
  const stale = Date.now() - jwksCache.fetchedAt > JWKS_TTL_MS;
  let jwk = !stale && jwksCache.keys.find((k) => k.kid === kid);
  if (!jwk) {
    // Unknown kid can mean Cloudflare rotated keys: refetch once.
    const res = await fetch(`${teamDomain}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
    jwksCache = { keys: (await res.json()).keys || [], fetchedAt: Date.now() };
    jwk = jwksCache.keys.find((k) => k.kid === kid);
  }
  if (!jwk) throw new Error("Unknown signing key");
  return crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

/** Returns the verified token payload, or throws. */
export async function verifyAccess(request, env) {
  const teamDomain = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  // Fail closed: a missing config must never mean "allow everyone".
  if (!teamDomain || !aud) throw new Error("Access verification is not configured");

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) throw new Error("Missing Access token");

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed Access token");
  const [h, p, sig] = parts;
  const header = b64urlToJson(h);
  if (header.alg !== "RS256") throw new Error("Unexpected token algorithm");

  const key = await getKey(teamDomain, header.kid);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlToBytes(sig),
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!valid) throw new Error("Invalid Access token signature");

  const payload = b64urlToJson(p);
  const now = Math.floor(Date.now() / 1000);
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new Error("Access token is for another application");
  if (payload.iss !== teamDomain) throw new Error("Access token has the wrong issuer");
  if (typeof payload.exp !== "number" || payload.exp < now) throw new Error("Access token expired");
  if (typeof payload.nbf === "number" && payload.nbf > now + 60) throw new Error("Access token not yet valid");
  return payload;
}
