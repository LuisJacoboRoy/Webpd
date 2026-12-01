BEGIN;

ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS reply_to_message_id text;

CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_messages_one_reply_per_inbound_idx
  ON public.whatsapp_messages (reply_to_message_id)
  WHERE direction = 'outbound' AND reply_to_message_id IS NOT NULL;

COMMIT;
