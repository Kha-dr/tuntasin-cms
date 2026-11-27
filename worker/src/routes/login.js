// Shows the Cloudflare Access token so it can be pasted into the sheet sidebar.
// The page holds a credential: never cache it, never frame it, never leak it
// through the Referer header.
const SECURE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
};

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// TuntasIn brand, same tokens as the sheet sidebar it pairs with.
const STYLE = `
  :root { color-scheme: light; }
  body { margin: 0; font: 14px/1.55 "Plus Jakarta Sans", system-ui, -apple-system, Arial, sans-serif; color: #0f172a; background: #f8fafc; }
  main { max-width: 30rem; margin: 3rem auto; padding: 0 1rem; }
  .brand { font-weight: 700; color: #0f5ed7; margin: 0 0 .75rem 2px; }
  .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 1.5rem; }
  h1 { font-size: 1.2rem; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 .5rem; }
  .ok { color: #15803d; }
  .bad { color: #dc2626; }
  p { margin: 0 0 1rem; color: #334155; }
  ol { margin: 0 0 1.25rem; padding-left: 1.25rem; color: #334155; }
  label { display: block; font-weight: 600; margin-bottom: .25rem; }
  textarea { box-sizing: border-box; width: 100%; height: 7rem; resize: none; padding: .6rem;
    font: 12px/1.45 ui-monospace, Consolas, monospace; color: #0f172a;
    border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; word-break: break-all; }
  button { cursor: pointer; width: 100%; min-height: 44px; margin-top: .75rem; border: 1px solid #0f5ed7; border-radius: 6px;
    font: 600 14px "Plus Jakarta Sans", system-ui, Arial, sans-serif; color: #fff; background: #0f5ed7; }
  button:hover { background: #0c4ab6; border-color: #0c4ab6; }
  button:active { background: #0a3e9c; }
  button:focus-visible, textarea:focus-visible { outline: 2px solid #0f5ed7; outline-offset: 2px; }
  #feedback { min-height: 1.5em; margin: .5rem 0 0; font-size: 13px; }
`;

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<style>${STYLE}</style>
</head>
<body><main><p class="brand">TuntasIn</p><div class="card">${body}</div></main></body>
</html>`;
}

export async function handleLogin(request) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((cookie) => {
      const [key, ...value] = cookie.trim().split("=");
      return [key, value.join("=")];
    }),
  );
  const cfAuthToken = cookies["CF_Authorization"];

  if (!cfAuthToken) {
    return new Response(
      page(
        "Not signed in · TuntasIn",
        `<h1 class="bad">You are not signed in to Cloudflare Access</h1>
        <p>This page only works behind the Cloudflare Access login. Close this tab and click
        <strong>Log in to Worker</strong> in the sheet sidebar again.</p>
        <p>If you keep landing here, the Access policy does not cover this Worker's address.</p>`,
      ),
      { status: 401, headers: SECURE_HEADERS },
    );
  }

  return new Response(
    page(
      "Login token · TuntasIn",
      `<h1 class="ok">Signed in</h1>
      <ol>
        <li>Copy the token below.</li>
        <li>Paste it into <strong>Token Key</strong> in the sheet sidebar and click <strong>Save token</strong>.</li>
      </ol>
      <label for="token">Token</label>
      <textarea id="token" readonly spellcheck="false">${escapeHtml(cfAuthToken)}</textarea>
      <button type="button" id="copy">Copy token</button>
      <p id="feedback" role="status" aria-live="polite"></p>
      <script>
        const token = document.getElementById("token");
        const feedback = document.getElementById("feedback");
        token.addEventListener("focus", () => token.select());
        document.getElementById("copy").addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(token.value);
            feedback.className = "ok";
            feedback.textContent = "Copied. You can close this tab and paste it in the sidebar.";
          } catch (e) {
            token.focus();
            token.select();
            feedback.className = "bad";
            feedback.textContent = "Your browser blocked copying. The token is selected: press Ctrl+C (Cmd+C on Mac).";
          }
        });
      </script>`,
    ),
    { status: 200, headers: SECURE_HEADERS },
  );
}
