/**
 * Freezes or unfreezes one account (t_users.dibekukan). A frozen account can log in
 * and see its dashboard, but the app refuses new tryouts and reviews. This is the
 * only write the sheet makes to t_users, so it changes this one column only.
 */
export async function handleFreeze(request, env) {
  try {
    const { email, dibekukan } = await request.json();
    if (typeof email !== 'string' || !email.includes('@') || typeof dibekukan !== 'boolean') {
      return Response.json({ success: false, error: 'email and dibekukan (true/false) are required' }, { status: 400 });
    }
    const res = await env.DB.prepare('UPDATE t_users SET dibekukan = ? WHERE email = ?')
      .bind(dibekukan ? 1 : 0, email)
      .run();
    if (!res.meta.changes) {
      return Response.json({ success: false, error: 'No account with that email' }, { status: 404 });
    }
    return Response.json({ success: true, result: { email, dibekukan } });
  } catch (e) {
    return Response.json({ success: false, error: e.message }, { status: 500 });
  }
}
