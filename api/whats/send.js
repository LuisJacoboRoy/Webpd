import { verifySession, getSupabaseClient } from '../../server/whatsapp-panel-auth.js';

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

const IMAGE_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png' };
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  const user = verifySession(process.env, req.headers.cookie || '');
  if (!user) return res.status(401).json({ ok: false });
  let body;
  try { body = await readJson(req); } catch { return res.status(400).json({ ok: false, error: 'Cuerpo inválido' }); }
  const conversationId = Number(body.conversationId);
  if (!conversationId) return res.status(400).json({ ok: false, error: 'Falta la conversación.' });
  const env = process.env;
  const supabase = getSupabaseClient(env);
  const { data: conv, error: cErr } = await supabase
    .from('whatsapp_conversations')
    .select('id, whatsapp_number')
    .eq('id', conversationId)
    .single();
  if (cErr || !conv) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });
  const url = `https://graph.facebook.com/v27.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;

  // Envío de imagen adjunta desde el panel: la imagen pasa por la API de
  // Meta (media upload) y no se guarda en Supabase, solo el registro.
  if (body.imageBase64) {
    const mimeType = String(body.mimeType || '');
    const caption = String(body.caption || '').trim();
    if (!IMAGE_MIMES[mimeType]) return res.status(400).json({ ok: false, error: 'Solo se pueden enviar imágenes JPG o PNG.' });
    if (caption.length > 1024) return res.status(400).json({ ok: false, error: 'El comentario es muy largo (máx. 1024 caracteres).' });
    const buffer = Buffer.from(String(body.imageBase64), 'base64');
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return res.status(400).json({ ok: false, error: 'La imagen debe pesar máximo 3 MB.' });
    const content = caption ? `[imagen enviada desde panel] ${caption}` : '[imagen enviada desde panel]';
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([buffer], { type: mimeType }), `panel.${IMAGE_MIMES[mimeType]}`);
    const mediaRes = await fetch(`https://graph.facebook.com/v27.0/${env.WHATSAPP_PHONE_NUMBER_ID}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` },
      body: form,
    });
    const mediaData = await mediaRes.json().catch(() => ({}));
    if (!mediaRes.ok || !mediaData.id) {
      await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, direction: 'outbound', role: 'assistant', content, message_type: 'image', delivery_state: 'send_rejected' });
      return res.status(502).json({ ok: false, error: 'WhatsApp rechazó la imagen.', detail: mediaData?.error?.message || '' });
    }
    const graphRes = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: conv.whatsapp_number, type: 'image', image: caption ? { id: mediaData.id, caption } : { id: mediaData.id } }),
    });
    const graphData = await graphRes.json().catch(() => ({}));
    if (!graphRes.ok) {
      await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, direction: 'outbound', role: 'assistant', content, message_type: 'image', delivery_state: 'send_rejected' });
      return res.status(502).json({ ok: false, error: 'WhatsApp rechazó el envío.', detail: graphData?.error?.message || '' });
    }
    const { data: row } = await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, meta_message_id: graphData?.messages?.[0]?.id || null, direction: 'outbound', role: 'assistant', content, message_type: 'image', delivery_state: 'sent' }).select('id, conversation_id, direction, role, content, message_type, delivery_state, created_at').single();
    await supabase.from('whatsapp_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);
    return res.status(200).json({ ok: true, message: row || null, wamid: graphData?.messages?.[0]?.id || null });
  }

  const text = String(body.text || '').trim();
  if (!text) return res.status(400).json({ ok: false, error: 'Falta el mensaje.' });
  if (text.length > 4096) return res.status(400).json({ ok: false, error: 'El mensaje es muy largo (máx. 4096 caracteres).' });
  const graphRes = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: conv.whatsapp_number, type: 'text', text: { body: text } }),
  });
  const graphData = await graphRes.json().catch(() => ({}));
  if (!graphRes.ok) {
    await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, direction: 'outbound', role: 'assistant', content: text, message_type: 'text', delivery_state: 'send_rejected' });
    return res.status(502).json({ ok: false, error: 'WhatsApp rechazó el envío.', detail: graphData?.error?.message || '' });
  }
  const { data: row } = await supabase.from('whatsapp_messages').insert({ conversation_id: conversationId, meta_message_id: graphData?.messages?.[0]?.id || null, direction: 'outbound', role: 'assistant', content: text, message_type: 'text', delivery_state: 'sent' }).select('id, conversation_id, direction, role, content, message_type, delivery_state, created_at').single();
  await supabase.from('whatsapp_conversations').update({ updated_at: new Date().toISOString() }).eq('id', conversationId);
  return res.status(200).json({ ok: true, message: row || null, wamid: graphData?.messages?.[0]?.id || null });
}
