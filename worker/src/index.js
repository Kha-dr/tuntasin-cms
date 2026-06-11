import { handleLogin } from './routes/login.js';
import { handleImport } from './routes/import.js';
import { handleExport } from './routes/export.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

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
