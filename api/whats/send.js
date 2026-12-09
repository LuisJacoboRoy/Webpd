import { verifySession, getSupabaseClient } from '../../server/whatsapp-panel-auth.js';
import { resolveWhatsAppNumber } from '../../server/whatsapp-assistant.js';

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const user = verifySession(process.env, req.headers.cookie || '');
  if (!user) return res.status(401).json({ ok: false });
  let body;
  try { body = await readJson(req); } catch { return res.status(400).json({ ok: false, error: 'Cuerpo inválido' }); }
  const text = String(body.text || '').trim();
  const conversationId = Number(body.conversationId);
  if (!text || !conversationId) return res.status(400).json({ ok: false, error: 'Falta el mensaje o la conversación.' });
  if (text.length > 4096) return res.status(400).json({ ok: false, error: 'El mensaje es muy largo (máx. 4096 caracteres).' });
  const env = process.env;
  const supabase = getSupabaseClient(env);
  const { data: conv, error: cErr } = await supabase
    .from('whatsapp_conversations')
    .select('id, whatsapp_number')
    .eq('id', conversationId)
    .single();
  if (cErr || !conv) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });
  // Número de la empresa que asiste esta conversación: el último evento del
  // webhook para ese cliente dice a qué número escribió (phone_number_id).
  // Sin ese dato, se usa el número de producción actual.
  let businessPhoneNumberId = null;
  const { data: ev } = await supabase
    .from('whatsapp_webhook_events')
    .select('phone_number_id')
    .eq('sender_number', conv.whatsapp_number)
    .not('phone_number_id', 'is', null)
    .order('received_at', { ascending: false })
    .limit(1);
  if (ev && ev[0]) businessPhoneNumberId = ev[0].phone_number_id;
  const number = resolveWhatsAppNumber(env, businessPhoneNumberId);
  const url = `https://graph.facebook.com/v27.0/${number.phoneNumberId}/messages`;
  const graphRes = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${number.accessToken}`, 'Content-Type': 'application/json' },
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
