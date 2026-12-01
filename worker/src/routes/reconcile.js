import { runPendingReconcile, runMonthlyHousekeeping } from '../cron/housekeeping.js';

/**
 * Triggers pending payment reconciliation on demand from the CMS.
 * Defaults to `reconcile_only` (Stage 1 only, no D1 pruning) so it is safe to run anytime.
 */
export async function handleReconcile(request, env, options = {}) {
  try {
    const rawBody = await request.text();
    let body = {};
    if (rawBody.trim()) {
      let parsed;
      try {
        parsed = JSON.parse(rawBody);
      } catch {
        return Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return Response.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
      }
      body = parsed;
    }

    const mode = body.mode === undefined ? 'reconcile_only' : body.mode;
    if (mode !== 'reconcile_only' && mode !== 'full') {
      return Response.json(
        { success: false, error: "Invalid mode: must be 'reconcile_only' or 'full'" },
        { status: 400 }
      );
    }

    const runOptions = {
      ...options,
      ...(body.staleMinutes !== undefined ? { staleMinutes: body.staleMinutes } : {}),
      ...(body.expireAfterMinutes !== undefined
        ? { expireAfterMinutes: body.expireAfterMinutes }
        : {}),
      ...(body.limit !== undefined ? { limit: body.limit } : {})
    };

    const result =
      mode === 'full'
        ? await runMonthlyHousekeeping(env, runOptions)
        : await runPendingReconcile(env, runOptions);

    return Response.json({ success: true, result });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
