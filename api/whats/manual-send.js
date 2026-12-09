import { timingSafeEqual } from 'node:crypto';
import { getSupabaseClient } from '../../server/whatsapp-panel-auth.js';

// Ruta temporal de un solo uso: reenvía como el ciclo normal del agente
// (visto + escribiendo + texto + registro en Supabase) un mensaje que el
// webhook no pudo procesar. Se protege con MANUAL_SEND_SECRET y se elimina
// junto con la variable después de usarla.

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function secretsEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  return ba.length > 0 && ba.length === bb.length && timingSafeEqual(ba, bb);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  let body;
  try { body = await readJson(req); } catch { return res.status(400).json({ ok: false, error: 'Cuerpo inválido' }); }
  if (!secretsEqual(body.secret, process.env.MANUAL_SEND_SECRET)) return res.status(401).json({ ok: false });
  const text = String(body.text || '').trim();
  const conversationId = Number(body.conversationId);
  if (!text || !conversationId) return res.status(400).json({ ok: false, error: 'Falta el mensaje o la conversación.' });
  if (text.length > 4096) return res.status(400).json({ ok: false, error: 'Mensaje muy largo.' });
  const env = process.env;
  const supabase = getSupabaseClient(env);
  const { data: conv, error: cErr } = await supabase
    .from('whatsapp_conversations')
    .select('id, whatsapp_number')
    .eq('id', conversationId)
    .single();
  if (cErr || !conv) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });
  const base = `https://graph.facebook.com/v27.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const headers = { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' };
  // Ciclo normal del agente: visto + escribiendo sobre el último entrante.
  try {
    await fetch(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: body.replyToWamid, typing_indicator: { type: 'text' } }),
    });
  } catch {}
  await sleep(1500);
  const graphRes = await fetch(base, {
    method: 'POST',
    headers,
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: conv.whatsapp_number, type: 'text', text: { body: text } }),
  });
  const graphData = await graphRes.json().catch(() => ({}));
  if (!graphRes.ok) {
    await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, direction: 'outbound', role: 'assistant', content: text, message_type: 'text', delivery_state: 'send_rejected' });
    return res.status(502).json({ ok: false, error: 'WhatsApp rechazó el envío.', detail: graphData?.error?.message || '' });
  }
  const { data: row } = await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, direction: 'outbound', role: 'assistant', content: text, message_type: 'text', delivery_state: 'sent' }).select('id, conversation_id, direction, role, content, message_type, delivery_state, created_at').single();
  await supabase.from('whatsapp_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);
  return res.status(200).json({ ok: true, message: row || null, wamid: graphData?.messages?.[0]?.id || null });
}
