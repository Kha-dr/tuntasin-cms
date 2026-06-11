export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && path === '/login') {
      // 1. Get the Cookie header from the incoming request
      const cookieHeader = request.headers.get('Cookie') || '';

      // 2. Parse the cookies to find CF_Authorization
      const cookies = Object.fromEntries(
        cookieHeader.split(';').map(cookie => {
          const [key, ...value] = cookie.trim().split('=');
          return [key, value.join('=')];
        })
      );

      const cfAuthToken = cookies['CF_Authorization'];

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
          { status: 401, headers: { 'Content-Type': 'text/html' } }
        );
      }

      // 4. Return the token back to the browser
      return new Response(
        `<!DOCTYPE html>
        <html>
          <head><style>body{font-family:sans-serif;padding:20px;} .token{background:#eee;padding:10px;word-break:break-all;border:1px solid #ccc;}</style></head>
          <body>
            <h2 style="color:green;">Token Extracted Successfully!</h2>
            <p>Copy the following Token Key to your Google Sheet Sidebar:</p>
            <div class="token"><strong>${cfAuthToken}</strong></div>
          </body>
        </html>`,
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }

    if (request.method === 'POST' && path === '/query') {
      // Cloudflare Access should be configured to protect this endpoint.
      // Therefore, if a request reaches here, it has a valid CF_Authorization token or bypassed Access.
      // We no longer need to manually check the token against the D1 DB.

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
