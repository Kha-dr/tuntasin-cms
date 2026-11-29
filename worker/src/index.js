import { handleImport } from './routes/import.js';
import { handleExport } from './routes/export.js';
import { handleFreeze } from './routes/freeze.js';
import { verifyAccess } from './access.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Every route requires a valid Access JWT. The sheet reaches the Worker with an
    // Access service token; a rejected token surfaces as AUTH_FAILED.
    try {
      await verifyAccess(request, env);
    } catch (e) {
      return Response.json({ success: false, error: 'Unauthorized', reason: e.message }, { status: 403 });
    }

    if (request.method === 'POST' && path === '/import') {
      return handleImport(request, env);
    }

    if (request.method === 'POST' && path === '/export') {
      return handleExport(request, env);
    }

    if (request.method === 'POST' && path === '/freeze') {
      return handleFreeze(request, env);
    }

    return new Response('Not Found', { status: 404 });
  }
};
