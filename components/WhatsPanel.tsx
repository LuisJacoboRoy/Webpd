// /whats — Panel de WhatsApp de Pinturas Diamante
// Ruta para el repo LuisJacoboRoy/Webpd (Vite + React).
// SEGURIDAD REAL (servidor): el login se verifica en api/whats/[action].js.
// La contraseña vive solo como hash scrypt en Supabase (tabla
// whatsapp_panel_auth); la sesión es una cookie httpOnly, Secure,
// SameSite=Lax, firmada con WHATS_PANEL_SESSION_SECRET (variable en Vercel).
// El navegador nunca ve el hash ni puede inventar la sesión. El primer
// acceso obliga a cambiar la contraseña inicial ("diamante").
// Instalar: copiar a components/WhatsPanel.tsx y agregar en App.tsx:
//   const WhatsPanel = lazy(() => import('./components/WhatsPanel'));
//   <Route path="/whats" element={<WhatsPanel />} />
// vercel.json ya reescribe /(.*) a /index.html; /api/* tiene prioridad.

import React, { useEffect, useState } from 'react';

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

const CONVERSATIONS = [
  {
    id: 3,
    name: 'Prueba interna',
    number: '+52 287 131 1971',
    first: '5 de diciembre de 2026 · 11:20',
    last: '5 de diciembre de 2026 · 11:38',
    count: 32,
    status: 'Automático',
    lastRead: true,
  },
  {
    id: 4,
    name: 'Cliente real',
    number: 'Cliente del 7 de diciembre',
    first: '7 de diciembre de 2026 · 09:45',
    last: '7 de diciembre de 2026 · 09:57',
    count: 6,
    status: 'Automático',
    lastRead: true,
  },
  {
    id: 5,
    name: 'Cliente real',
    number: 'Cliente del 7 de diciembre',
    first: '7 de diciembre de 2026 · 16:16',
    last: '7 de diciembre de 2026 · 18:04',
    count: 8,
    status: 'Automático',
    lastRead: true,
  },
];

const WhatsPanel: React.FC = () => {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    api('session').then(({ status }) => {
      if (status === 200) setAuthed(true);
      setChecking(false);
    });
  }, []);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [error, setError] = useState('');
  const [changing, setChanging] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [newPass2, setNewPass2] = useState('');
  const [selected, setSelected] = useState(CONVERSATIONS[0]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const { status, data } = await api('login', { username: user.trim(), password: pass });
    if (status !== 200 || !data.ok) return setError(data.error || 'Usuario o contraseña incorrectos.');
    if (data.mustChangePassword) {
      setChanging(true);
      return;
    }
    setAuthed(true);
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (newPass.length < 8) return setError('La nueva contraseña debe tener al menos 8 caracteres.');
    if (newPass !== newPass2) return setError('Las contraseñas nuevas no coinciden.');
    if (newPass === 'diamante') return setError('Elige una contraseña distinta a la inicial.');
    const { status, data } = await api('change-password', { username: user.trim(), currentPassword: pass, newPassword: newPass });
    if (status !== 200 || !data.ok) return setError(data.error || 'No se pudo cambiar la contraseña.');
    setAuthed(true);
  }

  function handleLogout() {
    api('logout', {});
    setAuthed(false);
    setChanging(false);
    setPass('');
  }

  if (checking) {
    return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0b141a', color: '#e9edef' }}>Cargando…</div>;
  }
  if (!authed) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0b141a', fontFamily: "'Optimistic Text', Inter, Figtree, system-ui, Helvetica, Arial, sans-serif", color: '#e9edef', padding: 16 }}>
        <form onSubmit={changing ? handleChangePassword : handleLogin} style={{ width: '100%', maxWidth: 360, background: '#111b21', borderRadius: 12, padding: 24 }}>
          <h1 style={{ fontFamily: "'Optimistic Display', Inter, Figtree, system-ui, sans-serif", fontSize: 22, margin: '0 0 4px' }}>Panel de WhatsApp</h1>
          <p style={{ margin: '0 0 20px', color: '#8696a0', fontSize: 14 }}>Pinturas Diamante · Acceso restringido</p>
          {changing ? (
            <>
              <p style={{ fontSize: 14, background: '#182229', borderRadius: 8, padding: 10 }}>Primer acceso: cambia la contraseña inicial antes de entrar.</p>
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Nueva contraseña</label>
              <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #2a3942', background: '#0b141a', color: '#e9edef' }} />
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Repite la nueva contraseña</label>
              <input type="password" value={newPass2} onChange={(e) => setNewPass2(e.target.value)} style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #2a3942', background: '#0b141a', color: '#e9edef' }} />
            </>
          ) : (
            <>
              <label style={{ display: 'block', fontSize: 13, margin: '0 0 4px' }}>Usuario</label>
              <input value={user} onChange={(e) => setUser(e.target.value)} autoComplete="username" style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #2a3942', background: '#0b141a', color: '#e9edef' }} />
              <label style={{ display: 'block', fontSize: 13, margin: '12px 0 4px' }}>Contraseña</label>
              <input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #2a3942', background: '#0b141a', color: '#e9edef' }} />
            </>
          )}
          {error && <p style={{ color: '#f15c6d', fontSize: 13 }}>{error}</p>}
          <button type="submit" style={{ width: '100%', marginTop: 16, padding: 11, borderRadius: 8, border: 0, background: '#00a884', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>
            {changing ? 'Cambiar contraseña y entrar' : 'Entrar'}
          </button>
          <p style={{ fontSize: 12, color: '#8696a0', marginTop: 12 }}>Vista previa: el panel aún no se conecta en vivo a Supabase ni envía mensajes.</p>
        </form>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0b141a', color: '#e9edef', fontFamily: "'Optimistic Text', Inter, Figtree, system-ui, Helvetica, Arial, sans-serif" }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 16px', background: '#111b21' }}>
        <strong style={{ fontFamily: "'Optimistic Display', Inter, Figtree, system-ui, sans-serif" }}>Panel de WhatsApp · Pinturas Diamante</strong>
        <button onClick={handleLogout} style={{ background: 'transparent', border: '1px solid #2a3942', color: '#e9edef', borderRadius: 8, padding: '6px 12px', cursor: 'pointer' }}>Salir</button>
      </header>
      <div style={{ display: 'flex', flexWrap: 'wrap' }}>
        <aside style={{ width: 320, maxWidth: '100%', borderRight: '1px solid #222d34', padding: 12 }}>
          <p style={{ fontSize: 13, color: '#8696a0' }}>Número asistiendo: <strong style={{ color: '#e9edef' }}>Administrador · {ASSISTANT_NUMBER}</strong></p>
          {CONVERSATIONS.map((c) => (
            <button key={c.id} onClick={() => setSelected(c)} style={{ display: 'block', width: '100%', textAlign: 'left', background: selected.id === c.id ? '#202c33' : 'transparent', border: 0, color: '#e9edef', borderRadius: 8, padding: 10, cursor: 'pointer', marginTop: 6 }}>
              <strong>{c.name}</strong>
              <div style={{ fontSize: 13, color: '#8696a0' }}>{c.number} · {c.count} mensajes</div>
            </button>
          ))}
        </aside>
        <main style={{ flex: 1, minWidth: 280, padding: 16 }}>
          <h2 style={{ fontFamily: "'Optimistic Display', Inter, Figtree, system-ui, sans-serif", margin: '0 0 4px' }}>{selected.name}</h2>
          <p style={{ fontSize: 13, color: '#8696a0', margin: '0 0 4px' }}>Asistió {ASSISTANT_NUMBER} · Administrador</p>
          <p style={{ fontSize: 13, color: '#8696a0', margin: '0 0 4px' }}>Primer mensaje: {selected.first} · Último mensaje: {selected.last}</p>
          <p style={{ fontSize: 13, color: '#8696a0', margin: '0 0 4px' }}>{selected.count} mensajes · {selected.status} · Última respuesta leída</p>
          <p style={{ fontSize: 13, color: '#8696a0' }}>Última actividad: {selected.last}. WhatsApp Cloud API no da presencia en línea.</p>
          <p style={{ fontSize: 12, color: '#8696a0', marginTop: 24 }}>Snapshot verificado al 8 de diciembre de 2026 · Datos de Supabase y Business Suite citados en esta vista, sin conexión en vivo desde esta página.</p>
        </main>
      </div>
    </div>
  );
};

export default WhatsPanel;
