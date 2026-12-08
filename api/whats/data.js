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
    const conversations = (convs || []).map((c) => ({ ...c, messages: byConv[c.id] || [] }));
    return res.status(200).json({ ok: true, assistantNumber: '+52 1 951 161 2598', conversations });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e && e.message ? e.message : e) });
  }
}
