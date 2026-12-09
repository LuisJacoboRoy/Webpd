import { verifySession, getSupabaseClient } from '../../server/whatsapp-panel-auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ ok: false });
  const user = verifySession(process.env, req.headers.cookie || '');
  if (!user) return res.status(401).json({ ok: false });
  try {
    const supabase = getSupabaseClient(process.env);
    const { data: convs, error: cErr } = await supabase
      .from('whatsapp_conversations')
      .select('id, whatsapp_number, display_name, automated_status, created_at, updated_at')
      .order('updated_at', { ascending: false });
    if (cErr) throw cErr;
    const ids = (convs || []).map((c) => c.id);
    let msgs = [];
    if (ids.length) {
      const { data, error: mErr } = await supabase
        .from('whatsapp_messages')
        .select('id, conversation_id, direction, role, content, message_type, delivery_state, created_at')
        .in('conversation_id', ids)
        .order('created_at', { ascending: true })
        .limit(1000);
      if (mErr) throw mErr;
      msgs = data || [];
    }
    const byConv = {};
    for (const m of msgs) (byConv[m.conversation_id] = byConv[m.conversation_id] || []).push(m);
    // A qué número de la empresa escribió cada cliente (último evento del webhook).
    const bizBySender = {};
    if ((convs || []).length) {
      const senders = (convs || []).map((c) => c.whatsapp_number);
      const { data: evs } = await supabase
        .from('whatsapp_webhook_events')
        .select('sender_number, whatsapp_number, phone_number_id, received_at')
        .in('sender_number', senders)
        .not('phone_number_id', 'is', null)
        .order('received_at', { ascending: false })
        .limit(500);
      for (const e of evs || []) {
        if (!bizBySender[e.sender_number]) {
          bizBySender[e.sender_number] = { businessNumber: e.whatsapp_number, businessPhoneNumberId: e.phone_number_id };
        }
      }
    }
    const businessNumbers = [];
    const seenBiz = new Set();
    for (const c of convs || []) {
      const b = bizBySender[c.whatsapp_number];
      if (b && !seenBiz.has(b.businessPhoneNumberId)) {
        seenBiz.add(b.businessPhoneNumberId);
        businessNumbers.push({ phoneNumberId: b.businessPhoneNumberId, displayNumber: b.businessNumber });
      }
    }
    const conversations = (convs || []).map((c) => ({
      ...c,
      messages: byConv[c.id] || [],
      businessNumber: bizBySender[c.whatsapp_number]?.businessNumber || null,
      businessPhoneNumberId: bizBySender[c.whatsapp_number]?.businessPhoneNumberId || null,
    }));
    return res.status(200).json({ ok: true, assistantNumber: '+52 1 951 161 2598', businessNumbers, conversations });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
  }
}
