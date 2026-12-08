import { verifySession, getSupabaseClient, verifyPassword, hashPassword, sessionCookie, clearCookie } from '../../server/whatsapp-panel-auth.js';

function json(res, status, body, cookie) {
  res.setHeader('Content-Type', 'application/json');
  if (cookie) res.setHeader('Set-Cookie', cookie);
  return res.status(status).json(body);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export default async function handler(req, res) {
  const env = process.env;
  const action = 'change-password';
  if (action === 'session') {
    if (req.method !== 'GET') return json(res, 405, { ok: false });
    const user = verifySession(env, req.headers.cookie || '');
    return user ? json(res, 200, { ok: true, user }) : json(res, 401, { ok: false });
  }
  if (action === 'logout') {
    if (req.method !== 'POST') return json(res, 405, { ok: false });
    return json(res, 200, { ok: true }, clearCookie());
  }
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Método no permitido' });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { ok: false, error: 'Cuerpo inválido' }); }
  const supabase = getSupabaseClient(env);
  const { data: row, error } = await supabase.from('whatsapp_panel_auth').select('username, password_salt, password_hash, must_change_password').eq('id', 1).single();
  if (error || !row) return json(res, 500, { ok: false, error: 'Panel no configurado' });
  if (action === 'login') {
    if (body.username !== row.username) return json(res, 401, { ok: false, error: 'Usuario o contraseña incorrectos.' });
    if (!verifyPassword(String(body.password || ''), row.password_salt, row.password_hash)) return json(res, 401, { ok: false, error: 'Usuario o contraseña incorrectos.' });
    if (row.must_change_password) return json(res, 200, { ok: true, mustChangePassword: true });
    return json(res, 200, { ok: true, user: row.username }, sessionCookie(env, row.username));
  }
  if (action === 'change-password') {
    const sessionUser = verifySession(env, req.headers.cookie || '');
    const withCurrent = body.username === row.username && verifyPassword(String(body.currentPassword || ''), row.password_salt, row.password_hash);
    if (!sessionUser && !withCurrent) return json(res, 401, { ok: false, error: 'No autorizado.' });
    const next = String(body.newPassword || '');
    if (next.length < 8) return json(res, 400, { ok: false, error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
    if (next === 'diamante') return json(res, 400, { ok: false, error: 'Elige una contraseña distinta a la inicial.' });
    const { salt, hash } = hashPassword(next);
    const { error: updError } = await supabase.from('whatsapp_panel_auth').update({ password_salt: salt, password_hash: hash, must_change_password: false, updated_at: new Date().toISOString() }).eq('id', 1);
    if (updError) return json(res, 500, { ok: false, error: 'No se pudo guardar la contraseña.' });
    return json(res, 200, { ok: true, user: row.username }, sessionCookie(env, row.username));
  }
  return json(res, 404, { ok: false, error: 'Acción no encontrada' });
}
