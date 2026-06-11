const LOGIN_HTML = `
<!DOCTYPE html>
<html>
<head>
  <title>Worker Login</title>
  <style>
    body { font-family: sans-serif; padding: 20px; max-width: 400px; margin: 0 auto; }
    div { margin-bottom: 15px; }
    input { width: 100%; padding: 8px; box-sizing: border-box; }
    button { padding: 10px 15px; background: #4285f4; color: white; border: none; cursor: pointer; width: 100%; }
    .hidden { display: none; }
    #status { margin-top: 15px; color: red; }
    #success { margin-top: 15px; color: green; word-break: break-all; }
  </style>
</head>
<body>
  <h2>Login to D1 Worker</h2>

  <div id="requestForm">
    <label>Email:</label>
    <input type="email" id="email" placeholder="user@example.com">
    <button onclick="requestOtp()">Send OTP</button>
  </div>

  <div id="verifyForm" class="hidden">
    <label>Enter OTP:</label>
    <input type="text" id="otp" placeholder="123456">
    <button onclick="verifyOtp()">Verify OTP</button>
  </div>

  <div id="status"></div>
  <div id="success" class="hidden"></div>

  <script>
    let currentEmail = '';

    async function requestOtp() {
      const email = document.getElementById('email').value;
      if(!email) return;
      currentEmail = email;

      const res = await fetch('/auth/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      const data = await res.json();

      if(data.success) {
        document.getElementById('requestForm').classList.add('hidden');
        document.getElementById('verifyForm').classList.remove('hidden');
        document.getElementById('status').innerText = 'OTP Sent (Check console/DB in real app)';
      } else {
        document.getElementById('status').innerText = data.error;
      }
    }

    async function verifyOtp() {
      const otp = document.getElementById('otp').value;
      if(!otp) return;

      const res = await fetch('/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: currentEmail, otp })
      });
      const data = await res.json();

      if(data.success) {
        document.getElementById('verifyForm').classList.add('hidden');
        document.getElementById('status').innerText = '';
        const successDiv = document.getElementById('success');
        successDiv.classList.remove('hidden');
        successDiv.innerHTML = '<strong>Login Successful!</strong><br>Copy this Token Key to your Google Sheet Sidebar:<br><br>' + data.token;
      } else {
        document.getElementById('status').innerText = data.error;
      }
    }
  </script>
</body>
</html>
`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Initialize auth table if it doesn't exist
    try {
      await env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS auth_tokens (
          email TEXT PRIMARY KEY,
          otp TEXT,
          token TEXT,
          expires_at INTEGER
        )
      `).run();
    } catch (e) {
      // Ignore if exists
    }

    if (request.method === 'GET' && path === '/login') {
      return new Response(LOGIN_HTML, {
        headers: { 'Content-Type': 'text/html' }
      });
    }

    if (request.method === 'POST' && path === '/auth/request') {
      const { email } = await request.json();
      if (!email) return Response.json({ success: false, error: 'Email required' }, { status: 400 });

      // Generate a 6-digit OTP
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

      await env.DB.prepare(
        'INSERT OR REPLACE INTO auth_tokens (email, otp, expires_at) VALUES (?, ?, ?)'
      ).bind(email, otp, expiresAt).run();

      // In a real app, send email here. For now, we simulate it.
      console.log(`OTP for ${email}: ${otp}`);

      return Response.json({ success: true, message: 'OTP generated' });
    }

    if (request.method === 'POST' && path === '/auth/verify') {
      const { email, otp } = await request.json();
      if (!email || !otp) return Response.json({ success: false, error: 'Email and OTP required' }, { status: 400 });

      const record = await env.DB.prepare('SELECT * FROM auth_tokens WHERE email = ?').bind(email).first();

      if (!record || record.otp !== otp || Date.now() > record.expires_at) {
        return Response.json({ success: false, error: 'Invalid or expired OTP' }, { status: 401 });
      }

      // Generate API token
      const token = crypto.randomUUID();
      await env.DB.prepare(
        'UPDATE auth_tokens SET token = ?, otp = NULL WHERE email = ?'
      ).bind(token, email).run();

      return Response.json({ success: true, token });
    }

    if (request.method === 'POST' && path === '/query') {
      const authHeader = request.headers.get('Authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 });
      }

      const token = authHeader.split(' ')[1];
      const validTokenRecord = await env.DB.prepare('SELECT email FROM auth_tokens WHERE token = ?').bind(token).first();

      if (!validTokenRecord) {
        return Response.json({ success: false, error: 'Unauthorized token' }, { status: 401 });
      }

      try {
        const { sql, params = [] } = await request.json();
        const result = await env.DB.prepare(sql).bind(...params).all();
        return Response.json({ success: true, result: result.results });
      } catch (e) {
        return Response.json({ success: false, error: e.message }, { status: 500 });
      }
    }

    return new Response('Not Found', { status: 404 });
  }
};
