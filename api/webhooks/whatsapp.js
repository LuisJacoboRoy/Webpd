import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { getSupabase } from '../../server/supabase.js';
import { processIncomingText } from '../../server/whatsapp-assistant.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_BODY_BYTES = 1_000_000;
const DELIVERY_STATES = new Set(['sent', 'delivered', 'read', 'failed']);

function logEvent(stage, correlationId, fields = {}, level = 'info') {
  const record = {
    stage,
    timestamp: new Date().toISOString(),
    correlationId,
    ...fields,
  };
  const log = level === 'error' ? console.error : console.info;
  log('WhatsApp webhook', record);
}

function safeErrorCode(error, fallback = 'INTERNAL_ERROR') {
  const code = error?.code || error?.name;
  return typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)
    ? code
    : fallback;
}

function createSafePayload(payload) {
  return {
    object: typeof payload.object === 'string' ? payload.object : null,
    entry: (Array.isArray(payload.entry) ? payload.entry : []).map(entry => ({
      id: typeof entry?.id === 'string' ? entry.id : null,
      changes: (Array.isArray(entry?.changes) ? entry.changes : []).map(change => ({
        field: typeof change?.field === 'string' ? change.field : null,
      })),
    })),
  };
}

// Errores que Meta manda en los estados de entrega (status.errors), por ejemplo
// cuando un mensaje queda "failed". Sin esto no se sabe el motivo del fallo.
function getStatusErrors(status) {
  if (!Array.isArray(status?.errors)) return null;
  const errors = status.errors
    .filter(error => error && typeof error === 'object')
    .map(error => ({
      code: Number.isInteger(error.code) ? error.code : null,
      title: typeof error.title === 'string' ? error.title.slice(0, 200) : null,
      message: typeof error.message === 'string' ? error.message.slice(0, 500) : null,
      details: typeof error.error_data?.details === 'string'
        ? error.error_data.details.slice(0, 500)
        : null,
    }))
    .filter(error => error.code !== null || error.title || error.message || error.details);
  return errors.length > 0 ? errors : null;
}

function getHeader(req, name) {
  const headers = req.headers;
  const value = typeof headers?.get === 'function'
    ? headers.get(name)
    : headers?.[name.toLowerCase()];
  return typeof value === 'string' ? value : null;
}

function equalStringsSafely(left, right) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

async function readRawBody(req) {
  if (typeof req[Symbol.asyncIterator] !== 'function') {
    throw new Error('Request stream is unavailable');
  }

  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, totalBytes);
}

function parseUnixTimestamp(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return null;
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function getEventKey(parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function getMessageContent(message) {
  const content = { ...message };
  delete content.id;
  delete content.from;
  delete content.timestamp;
  delete content.type;
  return Object.keys(content).length > 0 ? content : null;
}

function cleanShort(value, max = 200) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
}

// Accion de boton de plantilla (respuesta rapida) o interactivo.
// Solo se registra; no dispara respuesta del agente.
function getButtonAction(message) {
  const contextId = cleanShort(message?.context?.id, 200);
  if (message?.type === 'button') {
    const text = cleanShort(message.button?.text);
    if (!text) return null;
    return { kind: 'quick_reply', text, payload: cleanShort(message.button?.payload), context_message_id: contextId };
  }
  if (message?.type === 'interactive') {
    const reply = message.interactive?.button_reply || message.interactive?.list_reply;
    const text = cleanShort(reply?.title);
    if (!text) return null;
    return { kind: message.interactive.type || 'interactive', text, payload: cleanShort(reply?.id), context_message_id: contextId };
  }
  return null;
}

function normalizeWebhookEvents(payload) {
  const records = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (let changeIndex = 0; changeIndex < changes.length; changeIndex += 1) {
      const change = changes[changeIndex];
      const value = change?.value || {};
      const metadata = value.metadata || {};
      const whatsappNumber = metadata.display_phone_number || null;
      const phoneNumberId = metadata.phone_number_id || null;
      // Nombre de perfil que Meta manda en value.contacts: [{wa_id, profile:{name}}]
      const contactNames = {};
      for (const contact of Array.isArray(value.contacts) ? value.contacts : []) {
        if (typeof contact?.wa_id === 'string' && typeof contact?.profile?.name === 'string' && contact.profile.name.trim()) {
          contactNames[contact.wa_id] = contact.profile.name.trim();
        }
      }
      const initialCount = records.length;

      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        if (typeof message?.id !== 'string' || typeof message.type !== 'string') {
          throw new Error('Invalid WhatsApp message event');
        }
        records.push({
          event_key: getEventKey(['message', phoneNumberId, message.id]),
          event_type: 'message',
          message_id: message.id,
          sender_number: message.from || null,
          sender_name: contactNames[message.from] || null,
          whatsapp_number: whatsappNumber,
          phone_number_id: phoneNumberId,
          message_type: message.type,
          content: getMessageContent(message),
          meta_timestamp: parseUnixTimestamp(message.timestamp),
          message_state: null,
          payload: (() => {
            const buttonAction = getButtonAction(message);
            return buttonAction
              ? { ...createSafePayload(payload), button_action: buttonAction }
              : createSafePayload(payload);
          })(),
        });
      }

      for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
        if (typeof status?.id !== 'string' || typeof status.status !== 'string') {
          throw new Error('Invalid WhatsApp message status event');
        }
        const statusErrors = getStatusErrors(status);
        records.push({
          event_key: getEventKey([
            'status',
            phoneNumberId,
            status.id,
            status.status,
            String(status.timestamp || ''),
          ]),
          event_type: 'status',
          message_id: status.id,
          sender_number: status.recipient_id || null,
          whatsapp_number: whatsappNumber,
          phone_number_id: phoneNumberId,
          message_type: null,
          content: null,
          meta_timestamp: parseUnixTimestamp(status.timestamp),
          message_state: status.status,
          payload: statusErrors
            ? { ...createSafePayload(payload), status_errors: statusErrors }
            : createSafePayload(payload),
        });
      }

      if (records.length === initialCount) {
        const eventType = typeof change?.field === 'string' ? change.field : 'notification';
        records.push({
          event_key: getEventKey([
            'notification',
            entry.id || null,
            eventType,
            entry.time || null,
            changeIndex,
            value,
          ]),
          event_type: eventType,
          message_id: null,
          sender_number: null,
          whatsapp_number: whatsappNumber,
          phone_number_id: phoneNumberId,
          message_type: null,
          content: null,
          meta_timestamp: parseUnixTimestamp(entry.time),
          message_state: null,
          payload: createSafePayload(payload),
        });
      }
    }
  }

  if (records.length === 0) {
    records.push({
      event_key: getEventKey(['notification', payload]),
      event_type: 'notification',
      message_id: null,
      sender_number: null,
      whatsapp_number: null,
      phone_number_id: null,
      message_type: null,
      content: null,
      meta_timestamp: null,
      message_state: null,
      payload: createSafePayload(payload),
    });
  }

  return records;
}

function sendText(res, status, message) {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).send(message);
}

function getQueryValue(req, key) {
  const value = req.query?.[key];
  return typeof value === 'string' ? value : null;
}

export function createWhatsAppWebhookHandler(options = {}) {
  const env = options.env || process.env;
  const processAssistantMessage = options.processIncomingText || processIncomingText;
  const getSupabaseClient = options.getSupabaseClient || (() => getSupabase({
    url: env.SUPABASEW_SUPABASE_URL || env.SUPABASE_URL || env.STORAGE_SUPABASE_URL,
    serviceRoleKey: env.SUPABASEW_SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.STORAGE_SUPABASE_SERVICE_KEY,
  }));

  return async function whatsappWebhookHandler(req, res) {
    if (req.method === 'GET') {
      const verifyToken = env.WHATSAPP_VERIFY_TOKEN;
      if (!verifyToken) return sendText(res, 503, 'Webhook verification is not configured');

      const mode = getQueryValue(req, 'hub.mode');
      const token = getQueryValue(req, 'hub.verify_token');
      const challenge = getQueryValue(req, 'hub.challenge');
      if (mode === 'subscribe' && token && equalStringsSafely(token, verifyToken) && challenge !== null) {
        return sendText(res, 200, challenge);
      }
      return sendText(res, 403, 'Forbidden');
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return sendText(res, 405, 'Method Not Allowed');
    }

    const requestCorrelationId = randomUUID();
    logEvent('webhook_received', requestCorrelationId, { method: 'POST' });

    const hasSupabaseUrl =
      env.SUPABASEW_SUPABASE_URL || env.SUPABASE_URL || env.STORAGE_SUPABASE_URL;
    const hasSupabaseServiceRoleKey =
      env.SUPABASEW_SUPABASE_SERVICE_ROLE_KEY ||
      env.SUPABASE_SERVICE_ROLE_KEY ||
      env.STORAGE_SUPABASE_SERVICE_KEY;
    if (!env.META_APP_SECRET || !hasSupabaseUrl || !hasSupabaseServiceRoleKey) {
      return sendText(res, 503, 'Webhook is not configured');
    }

    let rawBody;
    try {
      rawBody = await readRawBody(req);
    } catch (error) {
      const status = error.statusCode || 400;
      return sendText(res, status, status === 413 ? 'Payload Too Large' : 'Invalid request body');
    }

    const suppliedSignature = getHeader(req, 'x-hub-signature-256');
    if (!suppliedSignature || !/^sha256=[\da-f]{64}$/i.test(suppliedSignature)) {
      return sendText(res, 401, 'Invalid signature');
    }

    const expectedSignature = `sha256=${createHmac('sha256', env.META_APP_SECRET)
      .update(rawBody)
      .digest('hex')}`;
    if (!equalStringsSafely(suppliedSignature.toLowerCase(), expectedSignature)) {
      return sendText(res, 401, 'Invalid signature');
    }

    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return sendText(res, 400, 'Invalid webhook payload');
      }
    } catch {
      return sendText(res, 400, 'Invalid webhook payload');
    }

    let records;
    try {
      records = normalizeWebhookEvents(payload);
    } catch {
      return sendText(res, 400, 'Invalid webhook event');
    }

    let insertedEventKeys;
    try {
      const supabase = getSupabaseClient();
      const safeRecords = records.map(record => ({ ...record, content: null }));
      const { data, error } = await supabase
        .from('whatsapp_webhook_events')
        .upsert(safeRecords, { onConflict: 'event_key', ignoreDuplicates: true })
        .select('event_key');
      if (error) throw error;
      insertedEventKeys = new Set((data || []).map(record => record.event_key));

      for (const record of records) {
        const correlationId = record.message_id || record.event_key;
        if (
          record.event_type === 'status' &&
          record.message_id &&
          DELIVERY_STATES.has(record.message_state)
        ) {
          const { error: statusError } = await supabase
            .from('whatsapp_messages')
            .update({ delivery_state: record.message_state, updated_at: new Date().toISOString() })
            .eq('meta_message_id', record.message_id);
          if (statusError) throw statusError;
          logEvent('delivery_status_updated', correlationId, {
            state: record.message_state,
            ...(record.payload?.status_errors
              ? { errors: record.payload.status_errors }
              : {}),
          });
        }
      }
    } catch (error) {
      logEvent('assistant_failed', requestCorrelationId, {
        code: safeErrorCode(error, 'SUPABASE_ERROR'),
        httpStatus: Number.isInteger(error?.status) ? error.status : undefined,
      }, 'error');
      return sendText(res, 503, 'Event could not be stored');
    }

    for (const record of records) {
      if (record.event_type !== 'message') continue;
      const correlationId = record.message_id || record.event_key;
      if (!insertedEventKeys.has(record.event_key)) {
        logEvent('duplicate_event_ignored', correlationId);
        continue;
      }
      const hasTextBody = typeof record.content?.text?.body === 'string';
      const classification = record.message_type === 'text' && hasTextBody
        ? 'supported_text'
        : 'unsupported';
      logEvent('message_classified', correlationId, {
        messageType: record.message_type,
        classification,
      });
      if (classification !== 'supported_text') {
        // Registro de botones de plantilla: queda en el historial del panel,
        // sin respuesta automática del agente.
        const buttonAction = record.payload?.button_action;
        if (buttonAction && record.sender_number) {
          try {
            const supabase = getSupabaseClient();
            let { data: conv } = await supabase
              .from('whatsapp_conversations')
              .select('id')
              .eq('whatsapp_number', record.sender_number)
              .maybeSingle();
            if (!conv) {
              const inserted = await supabase
                .from('whatsapp_conversations')
                .insert({ whatsapp_number: record.sender_number, display_name: record.sender_name || null })
                .select('id')
                .single();
              conv = inserted.data;
            }
            if (conv?.id) {
              await supabase.from('whatsapp_messages').insert({
                conversation_id: conv.id,
                meta_message_id: record.message_id,
                direction: 'inbound',
                role: 'user',
                content: `↩ ${buttonAction.text}`,
                message_type: 'button',
                delivery_state: 'completed',
              });
              await supabase
                .from('whatsapp_conversations')
                .update({ updated_at: new Date().toISOString() })
                .eq('id', conv.id);
            }
            logEvent('button_action_registered', correlationId, { text: buttonAction.text });
          } catch (error) {
            logEvent('button_action_register_failed', correlationId, {
              code: safeErrorCode(error, 'BUTTON_REGISTER_FAILED'),
            }, 'error');
          }
        }
        continue;
      }
      try {
        const result = await processAssistantMessage({
          env,
          getSupabaseClient,
          message: {
            id: record.message_id,
            from: record.sender_number,
            displayName: record.sender_name || null,
            timestamp: record.meta_timestamp
              ? String(Math.floor(new Date(record.meta_timestamp).getTime() / 1000))
              : null,
            type: 'text',
            text: record.content?.text,
          },
        });
        if (result?.status === 'not_configured') {
          logEvent('assistant_failed', correlationId, {
            code: 'ASSISTANT_NOT_CONFIGURED',
          }, 'error');
          return sendText(res, 200, 'EVENT_RECEIVED');
        }
        if (result?.status === 'review_required') {
          logEvent('assistant_review_required', correlationId, {
            code: 'ASSISTANT_REVIEW_REQUIRED',
          }, 'error');
          return sendText(res, 200, 'EVENT_RECEIVED');
        }
      } catch (error) {
        logEvent('assistant_failed', correlationId, {
          code: safeErrorCode(error, 'ASSISTANT_PROCESSING_FAILED'),
          httpStatus: Number.isInteger(error?.statusCode) ? error.statusCode : undefined,
        }, 'error');
        return sendText(res, 200, 'EVENT_RECEIVED');
      }
    }

    return sendText(res, 200, 'EVENT_RECEIVED');
  };
}

export default createWhatsAppWebhookHandler();
