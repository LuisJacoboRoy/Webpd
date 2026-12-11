// /panel — Panel de WhatsApp de Pinturas Diamante, conectado en vivo.
// Misma apariencia que la vista previa del espacio panel-de-whatsapp:
// tipografía Meta Optimistic, bandeja a la izquierda, chat a la derecha,
// filtros, toggle "Número asistiendo", cabecera limpia con colapso,
// compositor con menú +, llamada, reglas y configuración colapsadas.
// DATOS EN VIVO: /api/whats/data lee whatsapp_conversations y
// whatsapp_messages de Supabase (service_role) solo con sesión válida.
// ENVÍO REAL: /api/whats/send manda el texto por Graph v27.0 con el token
// de producción y lo registra en Supabase. Adjuntar archivo, imagen, audio
// y llamada siguen como en la vista previa (solo visual, no envían nada).

import React, { useEffect, useRef, useState } from 'react';

async function api(action: string, body?: unknown) {
  const res = await fetch(`/api/whats/${action}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const ASSISTANT_NUMBER = '+52 1 951 161 2598';
const TEST_NUMBER = '5212871311971';
const CATALOG_BASE = 'https://pinturasdiamante.com/img/catalog/';

type Msg = { id: number; conversation_id: number; direction: string; role: string; content: string; message_type: string; delivery_state: string; created_at: string };
type Conv = { id: number; whatsapp_number: string; display_name: string | null; automated_status: string; created_at: string; updated_at: string; messages: Msg[] };

function fmtDate(iso: string) {
  try {
    return new Date(iso).toLocaleString('es-MX', { timeZone: 'America/Mexico_City', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
}
function fmtNum(n: string) {
  const d = n.replace(/\D/g, '');
  if (d.startsWith('521') && d.length === 13) return `+52 1 ${d.slice(3, 6)} ${d.slice(6, 9)} ${d.slice(9)}`;
  if (d.startsWith('52') && d.length === 12) return `+52 ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  return `+${d}`;
}
function stripMarkers(text: string) {
  return text.split('\n').filter((l) => !l.trim().startsWith('IMAGEN_CATALOGO:')).join('\n').trim();
}
function imageFileOf(m: Msg): string | null {
  const a = m.content.match(/\[imagen catálogo\]\s*(\S+)/);
  if (a) return a[1];
  const b = stripMarkers(m.content).match(/(\S+\.(png|jpg|jpeg|webp))/i);
  return m.message_type === 'image' && b ? b[1] : null;
}
type TplButton = { type: string; text: string; url?: string; phone_number?: string };
type Tpl = { template: string; header_image?: string; body: string; footer?: string; buttons?: TplButton[] };
function parseTemplate(m: Msg): Tpl | null {
  if (m.message_type !== 'template') return null;
  try {
    const t = JSON.parse(m.content);
    if (t && typeof t.body === 'string') return t as Tpl;
  } catch { /* contenido anterior en texto plano */ }
  return { template: 'plantilla', body: m.content };
}
const ESTADO: Record<string, string> = { sent: 'Enviado', delivered: 'Entregado', read: 'Leído', completed: 'Completado', send_rejected: 'No enviado', generation_unknown: 'Sin respuesta', failed: 'Fallido', queued: 'En cola', sending: 'Enviando' };
function estadoEs(e: string) { return ESTADO[e] || e; }

function lastText(c: Conv) {
  const last = c.messages[c.messages.length - 1];
  if (!last) return 'Sin mensajes';
  if (last.message_type === 'image' && last.content.startsWith('[imagen enviada desde panel]')) return '🖼️ Imagen enviada desde el panel';
  const tpl = parseTemplate(last);
  if (tpl) return `📋 Plantilla ${tpl.template}: ${tpl.body.replace(/\s+/g, ' ').slice(0, 60)}`;
  const img = imageFileOf(last);
  if (img) return '📷 Imagen del catálogo';
  return stripMarkers(last.content).replace(/\s+/g, ' ').slice(0, 80) || 'Sin mensajes';
}

const FONT = "'Optimistic Text', Inter, Figtree, system-ui, Helvetica Neue, Helvetica, Arial, sans-serif";
const FONT_D = "'Optimistic Display', Inter, Figtree, system-ui, Helvetica Neue, Helvetica, Arial, sans-serif";
const C = { bg: '#0b141a', panel: '#111b21', panel2: '#202c33', line: '#222d34', text: '#e9edef', muted: '#8696a0', green: '#00a884', out: '#005c4b', in: '#202c33', accent: '#53bdeb' };

const WhatsPanel: React.FC = () => {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [changing, setChanging] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [convs, setConvs] = useState<Conv[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [filter, setFilter] = useState<'todas' | 'reales' | 'pruebas'>('todas');
  const [search, setSearch] = useState('');
  const [showAllNumbers, setShowAllNumbers] = useState(true);
  const [headerOpen, setHeaderOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [notice, setNotice] = useState('');
  const [recording, setRecording] = useState(false);
  const [recSecs, setRecSecs] = useState(0);
  const [calling, setCalling] = useState(false);
  const [callSecs, setCallSecs] = useState(0);
  const [previewMsgs, setPreviewMsgs] = useState<{ id: string; kind: string; text: string }[]>([]);
  const [pendingImage, setPendingImage] = useState<{ file: File; url: string } | null>(null);
  const [sentImageUrls, setSentImageUrls] = useState<Record<number, string>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);

  async function loadData() {
    setLoading(true);
    const { status, data } = await api('data');
    setLoading(false);
    if (status !== 200 || !data.ok) { setLoadError(data.error || 'No se pudieron cargar las conversaciones.'); return; }
    setLoadError('');
    setConvs(data.conversations || []);
    setSelectedId((prev) => prev ?? (data.conversations?.[0]?.id ?? null));
  }

  useEffect(() => {
    api('session').then(({ status }) => {
      if (status === 200) { setAuthed(true); loadData(); }
      setChecking(false);
    });
  }, []);
  useEffect(() => {
    if (!authed) return;
    const t = setInterval(loadData, 30000);
    return () => clearInterval(t);
  }, [authed]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [convs, selectedId, previewMsgs]);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);
  useEffect(() => {
    if (!calling) return;
    const t = setInterval(() => setCallSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [calling]);

  const selected = convs.find((c) => c.id === selectedId) || convs[0];
  const totalMsgs = convs.reduce((n, c) => n + c.messages.length, 0);
  const filtered = convs.filter((c) => {
    if (filter === 'pruebas' && c.whatsapp_number !== TEST_NUMBER) return false;
    if (filter === 'reales' && c.whatsapp_number === TEST_NUMBER) return false;
    if (search && !(c.whatsapp_number.includes(search) || (c.display_name || '').toLowerCase().includes(search.toLowerCase()))) return false;
    return true;
  });

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const { status, data } = await api('login', { username: user.trim(), password: pass });
    if (status !== 200 || !data.ok) return setError(data.error || 'Usuario o contraseña incorrectos.');
    if (data.mustChangePassword) { setChanging(true); return; }
    setAuthed(true); loadData();
  }
  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault(); setError('');
    if (newPass.length < 8) return setError('La nueva contraseña debe tener al menos 8 caracteres.');
    if (newPass !== newPass2) return setError('Las contraseñas nuevas no coinciden.');
    if (newPass === 'diamante') return setError('Elige una contraseña distinta a la inicial.');
    const { status, data } = await api('change-password', { username: user.trim(), currentPassword: pass, newPassword: newPass });
    if (status !== 200 || !data.ok) return setError(data.error || 'No se pudo cambiar la contraseña.');
    setAuthed(true); loadData();
  }
  function handleLogout() { api('logout', {}); setAuthed(false); setChanging(false); setPass(''); setConvs([]); }

  function pickImage(file: File) {
    if (!['image/jpeg', 'image/png'].includes(file.type)) { setSendError('Solo se pueden enviar imágenes JPG o PNG.'); return; }
    if (file.size > 3 * 1024 * 1024) { setSendError('La imagen debe pesar máximo 3 MB.'); return; }
    setSendError('');
    setPendingImage({ file, url: URL.createObjectURL(file) });
  }
  async function handleSend(e?: React.FormEvent) {
    e?.preventDefault();
    if (!selected || sending) return;
    if (pendingImage) {
      setSending(true); setSendError('');
      const caption = draft.trim();
      const imageBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = reject;
        reader.readAsDataURL(pendingImage.file);
      }).catch(() => '');
      const { status, data } = await api('send', { conversationId: selected.id, imageBase64, mimeType: pendingImage.file.type, caption });
      setSending(false);
      if (status !== 200 || !data.ok) { setSendError(data.error || 'No se pudo enviar la imagen.'); return; }
      if (data.message?.id) setSentImageUrls((prev) => ({ ...prev, [data.message.id]: pendingImage.url }));
      setPendingImage(null); setDraft('');
      loadData();
      return;
    }
    if (!draft.trim()) return;
    setSending(true); setSendError('');
    const text = draft.trim(); setDraft('');
    const { status, data } = await api('send', { conversationId: selected.id, text });
    setSending(false);
    if (status !== 200 || !data.ok) { setSendError(data.error || 'No se pudo enviar el mensaje.'); setDraft(text); return; }
    loadData();
  }
  function addPreview(kind: string, text: string) {
    setPreviewMsgs((p) => [...p, { id: String(Date.now()), kind, text }]);
    setNotice('Vista previa: esto no se envió a WhatsApp.');
    setTimeout(() => setNotice(''), 4000);
  }

  if (checking) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, color: C.text, fontFamily: FONT }}>Cargando…</div>;
  if (!authed) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.bg, fontFamily: FONT, color: C.text, padding: 16 }}>
        <form onSubmit={changing ? handleChangePassword : handleLogin} style={{ width: '100%', maxWidth: 360, background: C.panel, borderRadius: 12, padding: 24 }}>
          <h1 style={{ fontFamily: FONT_D, fontSize: 22, margin: '0 0 4px' }}>Panel de WhatsApp</h1>
          <p style={{ margin: '0 0 20px', color: C.muted, fontSize: 14 }}>Pinturas Diamante · Acceso restringido</p>
          {changing ? (
            <>
              <p style={{ fontSize: 14, background: '#182229', borderRadius: 8, padding: 10 }}>Primer acceso: cambia la contraseña inicial antes de entrar.</p>
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Nueva contraseña</label>
              <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.text }} />
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Repite la nueva contraseña</label>
              <input type="password" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.text }} />
            </>
          ) : (
            <>
              <label style={{ display: 'block', fontSize: 13, margin: '0 0 4px' }}>Usuario</label>
              <input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" style={{ width: '100%', padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.text }} />
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Contraseña</label>
              <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" style={{ width: '100%', padding: 10, borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.text }} />
            </>
          )}
          {error && <p style={{ color: '#f15c6d', fontSize: 13 }}>{error}</p>}
          <button type="submit" style={{ width: '100%', marginTop: 16, padding: 11, borderRadius: 8, border: 0, background: C.green, color: '#fff', fontWeight: 600, cursor: 'pointer' }}>{changing ? 'Cambiar contraseña y entrar' : 'Entrar'}</button>
          <p style={{ fontSize: 12, color: C.muted, marginTop: 12 }}>Conexión en vivo a Supabase y a la API de WhatsApp.</p>
        </form>
      </div>
    );
  }

  const selMsgs = selected ? selected.messages : [];
  const lastOut = selected ? [...selMsgs].reverse().find((m) => m.direction === 'outbound') : undefined;

  return (
    <div style={{ minHeight: '100vh', background: C.bg, color: C.text, fontFamily: FONT }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: C.panel }}>
        <strong style={{ fontFamily: FONT_D, fontSize: 18 }}>Panel de WhatsApp · Pinturas Diamante</strong>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: C.muted }}>
          <span>{convs.length} conversaciones · {totalMsgs} mensajes</span>
          <span>· Ciclo 16/16 sin error #10</span>
          <span>· Límite 250 destinatarios únicos / 24 h</span>
          <button onClick={loadData} style={{ background: 'transparent', border: `1px solid ${C.line}`, color: C.text, borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>{loading ? 'Actualizando…' : 'Actualizar'}</button>
          <button onClick={handleLogout} style={{ background: 'transparent', border: `1px solid ${C.line}`, color: C.text, borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>Salir</button>
        </div>
      </header>
      {loadError && <p style={{ color: '#f15c6d', fontSize: 13, padding: '8px 16px', margin: 0 }}>{loadError}</p>}

      <div style={{ display: 'flex', flexWrap: 'wrap' }}>
        <aside style={{ width: 340, maxWidth: '100%', borderRight: `1px solid ${C.line}`, padding: 12, minHeight: '70vh' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontFamily: FONT_D }}>Número asistiendo</strong>
            <button onClick={() => setShowAllNumbers(!showAllNumbers)} style={{ background: showAllNumbers ? C.green : C.panel2, color: '#fff', border: 0, borderRadius: 20, padding: '6px 12px', cursor: 'pointer', fontSize: 12 }}>
              {showAllNumbers ? 'Todos los números' : `${ASSISTANT_NUMBER} · Administrador`}
            </button>
          </div>
          <p style={{ fontSize: 13, color: C.muted, margin: '8px 0' }}>{ASSISTANT_NUMBER} · Administrador</p>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por número o nombre…" style={{ width: '100%', padding: '9px 10px', borderRadius: 8, border: `1px solid ${C.line}`, background: C.panel, color: C.text, fontSize: 13, fontFamily: FONT }} />
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            {([['todas', 'Todas'], ['reales', 'Clientes reales'], ['pruebas', 'Pruebas']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} style={{ background: filter === k ? C.green : C.panel2, color: '#fff', border: 0, borderRadius: 20, padding: '6px 12px', cursor: 'pointer', fontSize: 12 }}>{label}</button>
            ))}
          </div>
          {filtered.map((c) => (
            <button key={c.id} onClick={() => { setSelectedId(c.id); setHeaderOpen(false); setPreviewMsgs([]); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: selected?.id === c.id ? C.panel2 : 'transparent', border: 0, color: C.text, borderRadius: 8, padding: 10, cursor: 'pointer', marginTop: 6 }}>
              <strong>{c.display_name || (c.whatsapp_number === TEST_NUMBER ? 'Prueba interna' : 'Cliente real')}</strong>
              <div style={{ fontSize: 13, color: C.muted }}>{fmtNum(c.whatsapp_number)} · {c.messages.length} mensajes</div>
              <div style={{ fontSize: 13, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{lastText(c)}</div>
            </button>
          ))}
          {filtered.length === 0 && <p style={{ fontSize: 13, color: C.muted }}>No hay conversaciones con ese filtro.</p>}
        </aside>

        <main style={{ flex: 1, minWidth: 300, display: 'flex', flexDirection: 'column' }}>
          {selected ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: C.panel, borderBottom: `1px solid ${C.line}` }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ fontFamily: FONT_D }}>{fmtNum(selected.whatsapp_number)}</strong>
                  <div style={{ fontSize: 13, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{lastText(selected)}</div>
                </div>
                <button onClick={() => setCalling(true)} title="Llamada (vista previa)" style={{ background: C.green, color: '#fff', border: 0, borderRadius: '50%', width: 36, height: 36, cursor: 'pointer', fontSize: 16 }}>📞</button>
                <button onClick={() => setHeaderOpen(!headerOpen)} title="Ver datos de la conversación" style={{ background: C.panel2, color: C.text, border: 0, borderRadius: '50%', width: 36, height: 36, cursor: 'pointer', fontSize: 16 }}>{headerOpen ? '▴' : '▾'}</button>
              </div>
              {headerOpen && (
                <div style={{ padding: '12px 16px', background: C.panel, borderBottom: `1px solid ${C.line}`, fontSize: 13, color: C.muted }}>
                  <p style={{ margin: '2px 0' }}>Nombre de perfil: <strong style={{ color: C.text }}>{selected.display_name || 'Sin nombre de perfil'}</strong></p>
                  <p style={{ margin: '2px 0' }}>Cliente: {fmtNum(selected.whatsapp_number)} · Asistió {ASSISTANT_NUMBER} · Administrador</p>
                  <p style={{ margin: '2px 0' }}>Primer mensaje: {selected.messages[0] ? fmtDate(selected.messages[0].created_at) : '—'} · Último mensaje: {selected.messages.length ? fmtDate(selected.messages[selected.messages.length - 1].created_at) : '—'}</p>
                  <p style={{ margin: '2px 0' }}>{selected.messages.length} mensajes · {selected.automated_status === 'automated' ? 'Automático' : 'Pausa humana'} · {lastOut ? `Última respuesta ${estadoEs(lastOut.delivery_state)}` : 'Sin respuesta aún'}</p>
                  <p style={{ margin: '2px 0' }}>Última actividad: {selected.messages.length ? fmtDate(selected.messages[selected.messages.length - 1].created_at) : '—'}. WhatsApp Cloud API no da presencia en línea.</p>
                </div>
              )}
              <div ref={scrollRef} style={{ flex: 1, overflowY: 'auto', padding: 16, maxHeight: '62vh', background: C.bg }}>
                {selMsgs.map((m) => {
                  const tpl = parseTemplate(m);
                  if (tpl) {
                    return (
                      <div key={m.id} style={{ display: 'flex', justifyContent: m.direction === 'outbound' ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
                        <div style={{ width: 320, maxWidth: '85%', background: m.direction === 'outbound' ? C.out : C.in, borderRadius: 10, overflow: 'hidden', fontSize: 14 }}>
                          {tpl.header_image && <img src={tpl.header_image} alt={`Plantilla ${tpl.template}`} style={{ width: '100%', display: 'block' }} />}
                          <div style={{ padding: '8px 12px 4px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{tpl.body}</div>
                          {tpl.footer && <div style={{ padding: '0 12px', fontSize: 12, color: '#b8c4cc' }}>{tpl.footer}</div>}
                          <div style={{ fontSize: 11, color: '#b8c4cc', textAlign: 'right', padding: '2px 12px 8px' }}>{fmtDate(m.created_at)}{m.direction === 'outbound' ? ` · ${estadoEs(m.delivery_state)}` : ''}</div>
                          {(tpl.buttons || []).map((b, i) => (
                            <div key={i} style={{ borderTop: `1px solid ${C.line}`, padding: '9px 12px', textAlign: 'center', color: C.accent, fontSize: 14 }}>
                              {b.type === 'URL' ? '↗ ' : b.type === 'PHONE_NUMBER' ? '📞 ' : '↩ '}{b.text}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  }
                  if (m.message_type === 'image' && m.content.startsWith('[imagen enviada desde panel]')) {
                    const caption = m.content.replace('[imagen enviada desde panel]', '').trim();
                    const localUrl = sentImageUrls[m.id];
                    return (
                      <div key={m.id} style={{ display: 'flex', justifyContent: m.direction === 'outbound' ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
                        <div style={{ width: 280, maxWidth: '80%', background: m.direction === 'outbound' ? C.out : C.in, borderRadius: 10, overflow: 'hidden', fontSize: 14 }}>
                          {localUrl
                            ? <img src={localUrl} alt="Imagen enviada desde el panel" style={{ width: '100%', display: 'block' }} />
                            : <div style={{ padding: '18px 12px', textAlign: 'center', color: '#b8c4cc', fontSize: 13 }}>🖼️ Imagen enviada desde el panel</div>}
                          {caption && <div style={{ padding: '8px 12px 0', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{caption}</div>}
                          <div style={{ fontSize: 11, color: '#b8c4cc', textAlign: 'right', padding: '4px 12px 8px' }}>{fmtDate(m.created_at)}{m.direction === 'outbound' ? ` · ${estadoEs(m.delivery_state)}` : ''}</div>
                        </div>
                      </div>
                    );
                  }
                  const img = imageFileOf(m);
                  const text = stripMarkers(m.content);
                  return (
                    <div key={m.id} style={{ display: 'flex', justifyContent: m.direction === 'outbound' ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
                      <div style={{ maxWidth: '75%', background: m.direction === 'outbound' ? C.out : C.in, borderRadius: 10, padding: '8px 12px', fontSize: 14, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                        {img && <img src={CATALOG_BASE + encodeURIComponent(img)} alt={img} style={{ maxWidth: '100%', borderRadius: 8, marginBottom: 6, display: 'block' }} />}
                        {text && <div>{text}</div>}
                        <div style={{ fontSize: 11, color: '#b8c4cc', textAlign: 'right', marginTop: 4 }}>{fmtDate(m.created_at)}{m.direction === 'outbound' ? ` · ${estadoEs(m.delivery_state)}` : ''}</div>
                      </div>
                    </div>
                  );
                })}
                {previewMsgs.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
                    <div style={{ maxWidth: '75%', background: C.out, borderRadius: 10, padding: '8px 12px', fontSize: 14 }}>{p.text}</div>
                  </div>
                ))}
                {selMsgs.length === 0 && <p style={{ fontSize: 13, color: C.muted }}>Sin mensajes en esta conversación.</p>}
              </div>
              {notice && <p style={{ fontSize: 12, color: '#f0c35c', margin: '0 16px 4px' }}>{notice}</p>}
              {sendError && <p style={{ fontSize: 12, color: '#f15c6d', margin: '0 16px 4px' }}>{sendError}</p>}
              {recording && (
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 16px', color: '#f15c6d', fontSize: 13 }}>
                  <span>● Grabando {Math.floor(recSecs / 60)}:{String(recSecs % 60).padStart(2, '0')}</span>
                  <button onClick={() => { setRecording(false); addPreview('audio', `🎤 Nota de voz · 0:${String(recSecs).padStart(2, '0')}`); setRecSecs(0); }} style={{ background: C.green, color: '#fff', border: 0, borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>Enviar nota de voz</button>
                  <button onClick={() => { setRecording(false); setRecSecs(0); }} style={{ background: 'transparent', border: `1px solid ${C.line}`, color: C.text, borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>Cancelar</button>
                </div>
              )}
              {pendingImage && (
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', background: C.panel, borderTop: `1px solid ${C.line}` }}>
                  <img src={pendingImage.url} alt="Vista previa" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, display: 'block' }} />
                  <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pendingImage.file.name} · {(pendingImage.file.size / 1024).toFixed(0)} KB{sending ? ' · Enviando…' : ''}</div>
                  {!sending && <button type="button" onClick={() => setPendingImage(null)} style={{ background: 'transparent', border: `1px solid ${C.line}`, color: C.text, borderRadius: 8, padding: '6px 10px', cursor: 'pointer' }}>Quitar</button>}
                </div>
              )}
              <form onSubmit={handleSend} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 12, background: C.panel }}>
                <div style={{ position: 'relative' }}>
                  <button type="button" onClick={() => setMenuOpen(!menuOpen)} style={{ background: C.panel2, color: C.text, border: 0, borderRadius: '50%', width: 36, height: 36, cursor: 'pointer', fontSize: 18 }}>+</button>
                  {menuOpen && (
                    <div style={{ position: 'absolute', bottom: 44, left: 0, background: C.panel2, borderRadius: 10, padding: 6, minWidth: 190, zIndex: 5 }}>
                      <button type="button" onClick={() => { setMenuOpen(false); fileRef.current?.click(); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: C.text, padding: '8px 10px', cursor: 'pointer' }}>📎 Adjuntar archivo</button>
                      <button type="button" onClick={() => { setMenuOpen(false); imgRef.current?.click(); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: C.text, padding: '8px 10px', cursor: 'pointer' }}>🖼️ Imagen</button>
                      <button type="button" onClick={() => { setMenuOpen(false); setRecording(true); setRecSecs(0); }} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'transparent', border: 0, color: C.text, padding: '8px 10px', cursor: 'pointer' }}>🎤 Mensaje de audio</button>
                    </div>
                  )}
                </div>
                <input type="file" ref={fileRef} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) addPreview('file', `📎 ${f.name}`); e.target.value = ''; }} />
                <input type="file" accept="image/jpeg,image/png" ref={imgRef} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) pickImage(f); e.target.value = ''; }} />
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={pendingImage ? 'Agrega un comentario (opcional)…' : 'Escribe un mensaje…'} style={{ flex: 1, padding: '10px 12px', borderRadius: 8, border: `1px solid ${C.line}`, background: C.bg, color: C.text, fontSize: 13, fontFamily: FONT }} />
                <button type="button" onClick={() => setCalling(true)} title="Llamada (vista previa)" style={{ background: C.green, color: '#fff', border: 0, borderRadius: '50%', width: 36, height: 36, cursor: 'pointer', fontSize: 16 }}>📞</button>
                <button type="submit" disabled={sending} style={{ background: C.green, color: '#fff', border: 0, borderRadius: 8, padding: '10px 16px', cursor: 'pointer', fontWeight: 600 }}>{sending ? 'Enviando…' : 'Enviar'}</button>
              </form>
            </>
          ) : (
            <p style={{ padding: 16, color: C.muted }}>Cargando conversaciones…</p>
          )}
        </main>
      </div>

      <section style={{ padding: '12px 16px', borderTop: `1px solid ${C.line}` }}>
        <button onClick={() => setRulesOpen(!rulesOpen)} style={{ background: 'transparent', border: 0, color: C.text, cursor: 'pointer', fontFamily: FONT_D, fontSize: 15 }}>Reglas activas del agente {rulesOpen ? '▴' : '▾'}</button>
        {rulesOpen && (
          <ul style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
            <li>Saludo fijo: “Buen día, ¿qué tal? Somos Pinturas Diamante…”</li>
            <li>Imágenes solo del catálogo del repo, máximo 4 por cliente, cuando el cliente pide un producto o información de productos.</li>
            <li>Vinílica para casa: Diamaluxe, Diamaflex, Diamacril y Diamacolor, para muros interiores y exteriores.</li>
            <li>Ubicación con Google Maps: Ferrocarril y Las Culturas; si no indica sucursal, las dos.</li>
            <li>Indicador “escribiendo” y retraso natural antes de cada respuesta.</li>
          </ul>
        )}
      </section>
      <section style={{ padding: '12px 16px', borderTop: `1px solid ${C.line}` }}>
        <button onClick={() => setConfigOpen(!configOpen)} style={{ background: 'transparent', border: 0, color: C.text, cursor: 'pointer', fontFamily: FONT_D, fontSize: 15 }}>Configuración verificada {configOpen ? '▴' : '▾'}</button>
        {configOpen && (
          <ul style={{ fontSize: 13, color: C.muted, lineHeight: 1.6 }}>
            <li>Número de producción: {ASSISTANT_NUMBER} · Phone Number ID 1454836857714079</li>
            <li>Cuenta de mensajes: 1129795196632856 · WABA 2227585341155822</li>
            <li>Webhook: https://pinturas-web.vercel.app/api/webhooks/whatsapp · v27.0</li>
            <li>Supabase: pqcmhluzyzkgejweqlth.supabase.co · Vercel: pinturas-web (producción)</li>
          </ul>
        )}
      </section>
      <p style={{ fontSize: 12, color: C.muted, padding: '12px 16px 24px', margin: 0 }}>Conexión en vivo a Supabase y a la API de WhatsApp · Datos de producción, actualizados cada 30 segundos · Panel protegido con login en servidor.</p>

      {calling && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10, fontFamily: FONT }}>
          <div style={{ background: C.panel, borderRadius: 16, padding: 32, textAlign: 'center', color: C.text }}>
            <div style={{ fontSize: 48 }}>📞</div>
            <h2 style={{ fontFamily: FONT_D }}>{selected ? fmtNum(selected.whatsapp_number) : ''}</h2>
            <p style={{ color: C.muted }}>Llamada en curso (vista previa) · {Math.floor(callSecs / 60)}:{String(callSecs % 60).padStart(2, '0')}</p>
            <p style={{ fontSize: 12, color: '#f0c35c' }}>Vista previa: no se realizó ninguna llamada.</p>
            <button onClick={() => { setCalling(false); if (callSecs > 0) addPreview('call', `📞 Llamada · ${Math.floor(callSecs / 60)}:${String(callSecs % 60).padStart(2, '0')}`); setCallSecs(0); }} style={{ background: '#f15c6d', color: '#fff', border: 0, borderRadius: 8, padding: '10px 20px', cursor: 'pointer' }}>Colgar</button>
          </div>
        </div>
      )}
    </div>
  );
};

export default WhatsPanel;
