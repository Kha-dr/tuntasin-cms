export async function handleLogin(request) {
  // 1. Get the Cookie header from the incoming request
  const cookieHeader = request.headers.get("Cookie") || "";

  // 2. Parse the cookies to find CF_Authorization
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((cookie) => {
      const [key, ...value] = cookie.trim().split("=");
      return [key, value.join("=")];
    }),
  );

  const cfAuthToken = cookies["CF_Authorization"];

  // 3. If the token doesn't exist, the user isn't logged in via Access yet
  if (!cfAuthToken) {
    return new Response(
      `<!DOCTYPE html>
      <html>
        <head><style>body{font-family:sans-serif;padding:20px;}</style></head>
        <body>
          <h2 style="color:red;">CF_Authorization cookie not found</h2>
          <p>Please log in via Cloudflare Access first. If you are seeing this, ensure this route is protected by your Access policy.</p>
        </body>
      </html>`,
      { status: 401, headers: { "Content-Type": "text/html" } },
    );
  }

  // 4. Return the token back to the browser
  return new Response(
    `<!DOCTYPE html>
    <html>
      <head>
        <style>
          body{font-family:sans-serif;padding:20px;max-width:600px;margin:auto;}
          .token-container{position:relative;margin-top:20px;}
          .token{background:#f4f4f4;padding:15px;word-break:break-all;border:1px solid #ddd;border-radius:4px;font-family:monospace;font-size:14px;}
          button{margin-top:10px;padding:10px 20px;background:#4285f4;color:white;border:none;border-radius:4px;cursor:pointer;font-size:14px;width:100%;}
          button:hover{background:#3367d6;}
          #feedback{margin-top:10px;font-size:12px;color:#188038;font-weight:bold;text-align:center;display:none;}
        </style>
      </head>
      <body>
        <h2 style="color:#188038;">Login Successful!</h2>
        <p>Copy the token below and paste it into the <strong>Token Key</strong> field in your Google Sheet Sidebar:</p>
        <div class="token-container">
          <div class="token" id="tokenText">${cfAuthToken}</div>
          <button onclick="copyToken()" id="copyBtn">Copy Token to Clipboard</button>
          <div id="feedback">Copied!</div>
        </div>

        <script>
          function copyToken() {
            const token = document.getElementById('tokenText').innerText;
            navigator.clipboard.writeText(token).then(() => {
              const btn = document.getElementById('copyBtn');
              const feedback = document.getElementById('feedback');
              
              feedback.style.display = 'block';
              btn.innerText = 'Token Copied!';
              btn.style.background = '#34a853';
              
              setTimeout(() => {
                feedback.style.display = 'none';
                btn.innerText = 'Copy Token to Clipboard';
                btn.style.background = '#4285f4';
              }, 2000);
            });
          }
        </script>
      </body>
    </html>`,
    { status: 200, headers: { "Content-Type": "text/html" } },
  );
}
