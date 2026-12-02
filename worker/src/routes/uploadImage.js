// Blog images: the sheet sends one image (base64), the Worker stores it in R2 and
// returns the public URL to paste into konten_markdown.
const TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
const MAX_BYTES = 5 * 1024 * 1024;

export async function handleUploadImage(request, env) {
  if (!env.IMG || !env.IMG_PUBLIC_URL) {
    return Response.json({ success: false, error: "Penyimpanan gambar belum diatur di Worker." }, { status: 500 });
  }
  const { name, contentType, base64 } = await request.json();
  const ext = TYPES[contentType];
  if (!ext) return Response.json({ success: false, error: "Format harus PNG, JPG, WEBP, atau GIF." }, { status: 400 });
  const bytes = Uint8Array.from(atob(String(base64 || "")), (c) => c.charCodeAt(0));
  if (!bytes.length) return Response.json({ success: false, error: "File kosong." }, { status: 400 });
  if (bytes.length > MAX_BYTES) return Response.json({ success: false, error: "Ukuran gambar maksimal 5 MB." }, { status: 400 });

  const slug = String(name || "gambar").replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "gambar";
  const key = `blog/${new Date().toISOString().slice(0, 7)}/${slug}-${crypto.randomUUID().slice(0, 6)}.${ext}`;
  await env.IMG.put(key, bytes, {
    httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" },
  });
  return Response.json({ success: true, url: `${env.IMG_PUBLIC_URL.replace(/\/$/, "")}/${key}` });
}
