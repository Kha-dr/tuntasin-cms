// Monthly: delete blog images in R2 that no post in the app's t_blogs uses and that are
// older than 30 days. The Worker cannot see the sheet, so a draft only in the sheet does
// not protect its images; the Blog dialog warns about that.
// IMG_PRUNE_ENABLED: "1" = delete, "dry" = only log what would go, anything else = off.
const MAX_AGE_MS = 30 * 86_400_000;

export async function pruneBlogImages(env, { nowMs = Date.now(), mode = env.IMG_PRUNE_ENABLED } = {}) {
  mode = String(mode || "");
  if (!env.IMG || (mode !== "1" && mode !== "dry")) return { skipped: true };

  const rows = (await env.DB.prepare("SELECT konten_markdown FROM t_blogs").all()).results || [];
  const text = rows.map((r) => String(r.konten_markdown || "")).join("\n");

  const orphans = [];
  let cursor;
  do {
    const page = await env.IMG.list({ prefix: "blog/", cursor });
    for (const o of page.objects) {
      if (nowMs - new Date(o.uploaded).getTime() < MAX_AGE_MS) continue;
      if (!text.includes(o.key)) orphans.push(o.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  if (mode === "1" && orphans.length) {
    for (let i = 0; i < orphans.length; i += 1000) await env.IMG.delete(orphans.slice(i, i + 1000));
  }
  console.log(`[img-prune] ${mode === "1" ? "deleted" : "would delete"} ${orphans.length}`, orphans);
  return { mode, orphans };
}
