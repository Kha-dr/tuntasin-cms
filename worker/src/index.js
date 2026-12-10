import { handleImport } from './routes/import.js';
import { handleExport } from './routes/export.js';
import { handleFreeze } from './routes/freeze.js';
import { handleReconcile } from './routes/reconcile.js';
import { handleUploadImage } from './routes/uploadImage.js';
import { verifyAccess } from './access.js';
import { runMonthlyHousekeeping } from './cron/housekeeping.js';
import { runDailyDigest } from './cron/digest.js';
import { pruneBlogImages } from './cron/imgPrune.js';
import { handleSupport } from './routes/support.js';
import { handleContent } from './routes/content.js';
import { handleAnalyticsExport } from './routes/analytics.js';
import { handleInboundEmail } from './email/inbound.js';

export const MONTHLY_CRON = '0 20 19 * *';
export const DAILY_CRON = '0 12 * * *';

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

    if (request.method === 'POST' && path === '/upload-image') {
      return handleUploadImage(request, env);
    }

    if (request.method === 'POST' && (path === '/usage' || path === '/delete-unused')) {
      return handleContent(request, env, path);
    }

    if (request.method === 'POST' && path.startsWith('/support/')) {
      return handleSupport(request, env, path);
    }

    if (request.method === 'POST' && path === '/reconcile') {
      return handleReconcile(request, env);
    }

    if (request.method === 'POST' && path === '/analytics/export') {
      return handleAnalyticsExport(request, env);
    }

    return new Response('Not Found', { status: 404 });
  },

  // Two crons: monthly housekeeping (20th, 03:00 WIB) and the daily digest (19:00 WIB).
  async scheduled(event, env, ctx) {
    const nowMs = event?.scheduledTime;
    if (event?.cron === DAILY_CRON) {
      // Off until DIGEST_ENABLED = "1" (wrangler.toml [vars]).
      if (String(env.DIGEST_ENABLED || '') === '1') ctx.waitUntil(runDailyDigest(env, { nowMs }));
    }
    else {
      ctx.waitUntil(runMonthlyHousekeeping(env, { nowMs }));
      // Off until IMG_PRUNE_ENABLED = "1" (or "dry" to only log).
      ctx.waitUntil(pruneBlogImages(env, { nowMs }));
    }
  },

  // help@tuntasin.site (Cloudflare Email Routing -> this Worker).
  async email(message, env, ctx) {
    await handleInboundEmail(message, env);
  }
};
