// api/whats/auth.js — Seguridad real del panel /whats (servidor, no navegador).
// NO ENVIAR A PRODUCCIÓN TODAVÍA: preparado para revisión de Luis.
// Copiar a api/whats/auth.js en el repo LuisJacoboRoy/Webpd.
//
// Cómo funciona:
//  - La contraseña NUNCA está en el código ni en el JS del navegador. Su hash
//    scrypt vive en Supabase, tabla whatsapp_panel_auth (una sola fila, ver
//    supabase/migrations/20261208120000_whatsapp_panel_auth.sql).
//  - El login verifica el hash en el servidor y, si es correcto, emite una
//    cookie de sesión httpOnly, Secure, SameSite=Lax, firmada con HMAC-SHA256
//    usando WHATS_PANEL_SESSION_SECRET (variable de entorno en Vercel, nunca
//    en el repo). El navegador no puede inventarla ni leerla desde JS.
//  - Cada dato del panel debe pedirse al servidor con esa cookie válida; sin
//    sesión el servidor no entrega nada (ver api/whats/session.js).
//  - Primer acceso: must_change_password=true obliga a cambiar la contraseña
//    antes de entrar. El cambio actualiza el hash en Supabase.
//  - Sin dependencias nuevas: solo node:crypto y el cliente Supabase del repo.

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getSupabase } from '../../server/supabase.js';

const COOKIE_NAME = 'whats_panel_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 h

function getSupabaseClient(env) {
  return getSupabase({
    url: env.SUPABASEW_SUPABASE_URL || env.SUPABASE_URL || env.STORAGE_SUPABASE_URL,
    serviceRoleKey: env.SUPABASEW_SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY || env.STORAGE_SUPABASE_SERVICE_KEY,
  });
}

function verifyPassword(password, saltHex, hashHex) {
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, salt, 64);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function hashPassword(password) {
  const salt = randomBytes(16);
  return { salt: salt.toString('hex'), hash: scryptSync(password, salt, 64).toString('hex') };
}

function signSession(env, username) {
  const secret = env.WHATS_PANEL_SESSION_SECRET;
  if (!secret) throw new Error('WHATS_PANEL_SESSION_SECRET no configurado');
  const payload = JSON.stringify({ u: username, exp: Date.now() + SESSION_TTL_MS });
  const body = Buffer.from(payload).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySession(env, cookieHeader) {
  const secret = env.WHATS_PANEL_SESSION_SECRET;
  if (!secret || !cookieHeader) return null;
  const match = cookieHeader.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  const [body, sig] = match[1].split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < Date.now()) return null;
    return payload.u;
  } catch {
    return null;
  }
}

function sessionCookie(env, username) {
  return `${COOKIE_NAME}=${signSession(env, username)}; HttpOnly; Secure; SameSite=Lax; Path=/whats; Max-Age=${SESSION_TTL_MS / 1000}`;
}

function clearCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/whats; Max-Age=0`;
}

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

export default async function whatsAuthHandler(req, res) {
  const env = process.env;
  const url = new URL(req.url, 'http://localhost');
  const action = url.pathname.split('/').pop(); // login | session | change-password | logout

  if (action === 'session' && req.method === 'GET') {
    const user = verifySession(env, req.headers.cookie || '');
    return user ? json(res, 200, { ok: true, user }) : json(res, 401, { ok: false });
  }

  if (action === 'logout' && req.method === 'POST') {
    return json(res, 200, { ok: true }, clearCookie());
  }

  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Método no permitido' });

  let body;
  try {
    body = await readJson(req);
  } catch {
    return json(res, 400, { ok: false, error: 'Cuerpo inválido' });
  }

  const supabase = getSupabaseClient(env);
  const { data: row, error } = await supabase
    .from('whatsapp_panel_auth')
    .select('username, password_salt, password_hash, must_change_password')
    .eq('id', 1)
    .single();
  if (error || !row) return json(res, 500, { ok: false, error: 'Panel no configurado' });

  if (action === 'login') {
    if (body.username !== row.username) return json(res, 401, { ok: false, error: 'Usuario o contraseña incorrectos.' });
    if (!verifyPassword(String(body.password || ''), row.password_salt, row.password_hash)) {
      return json(res, 401, { ok: false, error: 'Usuario o contraseña incorrectos.' });
    }
    if (row.must_change_password) {
      return json(res, 200, { ok: true, mustChangePassword: true });
    }
    return json(res, 200, { ok: true, user: row.username }, sessionCookie(env, row.username));
  }

  if (action === 'change-password') {
    // Se permite con la contraseña actual (primer acceso) o con sesión válida.
    const sessionUser = verifySession(env, req.headers.cookie || '');
    const withCurrent = body.username === row.username &&
      verifyPassword(String(body.currentPassword || ''), row.password_salt, row.password_hash);
    if (!sessionUser && !withCurrent) return json(res, 401, { ok: false, error: 'No autorizado.' });
    const next = String(body.newPassword || '');
    if (next.length < 8) return json(res, 400, { ok: false, error: 'La nueva contraseña debe tener al menos 8 caracteres.' });
    if (next === 'diamante') return json(res, 400, { ok: false, error: 'Elige una contraseña distinta a la inicial.' });
    const { salt, hash } = hashPassword(next);
    const { error: updError } = await supabase
      .from('whatsapp_panel_auth')
      .update({ password_salt: salt, password_hash: hash, must_change_password: false, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (updError) return json(res, 500, { ok: false, error: 'No se pudo guardar la contraseña.' });
    return json(res, 200, { ok: true, user: row.username }, sessionCookie(env, row.username));
  }

  return json(res, 404, { ok: false, error: 'Acción no encontrada' });
}
