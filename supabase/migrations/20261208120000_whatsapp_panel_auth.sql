-- whatsapp_panel_auth: credencial del panel /whats (una sola fila).
-- NO ENVIAR A PRODUCCIÓN TODAVÍA. Copiar a
-- supabase/migrations/20261208120000_whatsapp_panel_auth.sql en el repo.
-- El hash inicial se genera con scripts/generate-whats-hash.js (corre local,
-- nunca se sube el hash al repo) y se inserta con la contraseña inicial
-- "diamante" + must_change_password = true, para que el primer acceso
-- obligue a cambiarla. Solo service_role puede leer/escribir esta tabla.
BEGIN;

CREATE TABLE IF NOT EXISTS public.whatsapp_panel_auth (
  id int PRIMARY KEY,
  username text NOT NULL,
  password_salt text NOT NULL,
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.whatsapp_panel_auth ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.whatsapp_panel_auth FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.whatsapp_panel_auth TO service_role;

COMMIT;
