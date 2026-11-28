import { handleLogin } from './routes/login.js';
import { handleImport } from './routes/import.js';
import { handleExport } from './routes/export.js';
import { verifyAccess } from './access.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Every route, /login included, requires a valid Access login. The sheet
    // maps 403 / "Unauthorized" to "log in again".
    try {
      await verifyAccess(request, env);
    } catch (e) {
      return Response.json({ success: false, error: 'Unauthorized', reason: e.message }, { status: 403 });
    }

    if (request.method === 'GET' && path === '/login') {
      return handleLogin(request);
    }

    if (request.method === 'POST' && path === '/import') {
      return handleImport(request, env);
    }

    if (request.method === 'POST' && path === '/export') {
      return handleExport(request, env);
    }

    return new Response('Not Found', { status: 404 });
  }
};
