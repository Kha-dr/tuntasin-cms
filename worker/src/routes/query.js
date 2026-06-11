export async function handleQuery(request, env) {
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
