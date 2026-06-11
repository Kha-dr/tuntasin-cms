import { handleLogin } from './routes/login.js';
import { handleQuery } from './routes/query.js';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && path === '/login') {
      return handleLogin(request);
    }

    if (request.method === 'POST' && path === '/query') {
      return handleQuery(request, env);
    }

    return new Response('Not Found', { status: 404 });
  }
};
