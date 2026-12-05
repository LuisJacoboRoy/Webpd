import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createWhatsAppWebhookHandler } from './whatsapp.js';

const appSecret = 'test-meta-app-secret';
const env = {
  WHATSAPP_VERIFY_TOKEN: 'test-verify-token',
  META_APP_SECRET: appSecret,
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
};

function createResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };
}

function createGetRequest(token) {
  return {
    method: 'GET',
    query: {
      'hub.mode': 'subscribe',
      'hub.verify_token': token,
      'hub.challenge': 'challenge-value',
    },
    headers: {},
  };
}

function createPostRequest(payload, signatureOverride) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = signatureOverride ||
    `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const request = Readable.from([rawBody]);
  request.method = 'POST';
  request.headers = { 'x-hub-signature-256': signature };
  return request;
}

function createHarness({
  persistError,
  statusError,
  env: handlerEnv = env,
  assistantResult = { status: 'replied' },
  processIncomingText,
} = {}) {
  const records = new Map();
  const calls = [];
  const assistantCalls = [];
  const handler = createWhatsAppWebhookHandler({
    env: handlerEnv,
    processIncomingText: processIncomingText || (async input => {
      assistantCalls.push(input);
      return assistantResult;
    }),
    getSupabaseClient() {
      return {
        from(table) {
          if (table === 'whatsapp_webhook_events') {
            return {
              upsert(rows, options) {
                calls.push({ table, rows, options });
                return {
                  select: async () => {
                    if (persistError) return { error: persistError };
                    const inserted = rows.filter(row => !records.has(row.event_key));
                    for (const row of inserted) records.set(row.event_key, row);
                    return { data: inserted.map(row => ({ event_key: row.event_key })), error: null };
                  },
                };
              },
            };
          }
          if (table === 'whatsapp_messages') {
            return {
              update(values) {
                const update = { table, values };
                calls.push(update);
                return {
                  eq(column, value) {
                    update[column] = value;
                    return Promise.resolve({ error: statusError || null });
                  },
                };
              },
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
      };
    },
  });
  return { handler, records, calls, assistantCalls };
}

function messagePayload(changeValue) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'business-account-id',
      changes: [{
        field: 'messages',
        value: {
          metadata: {
            display_phone_number: '15550001111',
            phone_number_id: 'phone-number-id',
          },
          ...changeValue,
        },
      }],
    }],
  };
}

test('GET verifies a valid Meta token and returns the challenge as plain text', async () => {
  const { handler } = createHarness();
  const res = createResponse();

  await handler(createGetRequest(env.WHATSAPP_VERIFY_TOKEN), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'challenge-value');
  assert.equal(res.headers['content-type'], 'text/plain; charset=utf-8');
});

test('GET rejects an invalid verification token', async () => {
  const { handler } = createHarness();
  const res = createResponse();

  await handler(createGetRequest('wrong-token'), res);

  assert.equal(res.statusCode, 403);
  assert.equal(res.body, 'Forbidden');
});

test('POST verifies the signature, persists a private-free event and forwards text to the assistant', async () => {
  const { handler, records, assistantCalls } = createHarness();
  const res = createResponse();
  const payload = messagePayload({
    messages: [{
      id: 'wamid.text-1',
      from: '15551234567',
      timestamp: '1760000000',
      type: 'text',
      text: { body: 'Hola, mensaje privado' },
    }],
  });

  await handler(createPostRequest(payload), res);

  const [record] = records.values();
  assert.equal(res.statusCode, 200);
  assert.equal(records.size, 1);
  assert.equal(record.event_type, 'message');
  assert.equal(record.message_id, 'wamid.text-1');
  assert.equal(record.message_type, 'text');
  assert.equal(record.content, null);
  assert.equal(JSON.stringify(record.payload).includes('mensaje privado'), false);
  assert.equal(assistantCalls.length, 1);
  assert.equal(assistantCalls[0].message.id, 'wamid.text-1');
  assert.equal(assistantCalls[0].message.text.body, 'Hola, mensaje privado');
});

test('POST classifies unsupported message types and does not invoke the assistant', async () => {
  const { handler, records, assistantCalls } = createHarness();
  const res = createResponse();

  await handler(createPostRequest(messagePayload({
    messages: [{
      id: 'wamid.image-1',
      from: '15551234567',
      timestamp: '1760000001',
      type: 'image',
      image: { id: 'media-id', mime_type: 'image/jpeg', caption: 'Private caption' },
    }],
  })), res);

  assert.equal(res.statusCode, 200);
  assert.equal([...records.values()][0].message_type, 'image');
  assert.equal([...records.values()][0].content, null);
  assert.equal(JSON.stringify([...records.values()][0].payload).includes('Private caption'), false);
  assert.equal(assistantCalls.length, 0);
});

for (const state of ['sent', 'delivered', 'read', 'failed']) {
  test(`POST independently updates the ${state} delivery status`, async () => {
    const { handler, records, calls, assistantCalls } = createHarness();
    const res = createResponse();

    await handler(createPostRequest(messagePayload({
      statuses: [{
        id: 'wamid.outbound-1',
        status: state,
        timestamp: '1760000002',
        recipient_id: '15551234567',
      }],
    })), res);

    assert.equal(res.statusCode, 200);
    assert.equal([...records.values()][0].message_state, state);
    assert(calls.some(call =>
      call.table === 'whatsapp_messages' && call.values.delivery_state === state
    ));
    assert.equal(assistantCalls.length, 0);
  });
}

test('a repeated inbound event is not processed by the assistant more than once', async () => {
  let processCalls = 0;
  const { handler, records } = createHarness({
    processIncomingText: async () => {
      processCalls += 1;
      return { status: 'replied' };
    },
  });
  const payload = messagePayload({
    messages: [{
      id: 'wamid.duplicate-1',
      from: '15551234567',
      timestamp: '1760000003',
      type: 'text',
      text: { body: 'Hola' },
    }],
  });

  const firstResponse = createResponse();
  await handler(createPostRequest(payload), firstResponse);
  const secondResponse = createResponse();
  await handler(createPostRequest(payload), secondResponse);

  assert.equal(firstResponse.statusCode, 200);
  assert.equal(secondResponse.statusCode, 200);
  assert.equal(records.size, 1);
  assert.equal(processCalls, 1);
});

test('POST acknowledges a processing failure after persisting the event and does not retry it', async () => {
  let processCalls = 0;
  const { handler, records } = createHarness({
    processIncomingText: async () => {
      processCalls += 1;
      throw Object.assign(new Error('Assistant processing failed'), {
        code: 'ASSISTANT_PROCESSING_FAILED',
      });
    },
  });
  const payload = messagePayload({
    messages: [{
      id: 'wamid.processing-error',
      from: '15551234567',
      timestamp: '1760000009',
      type: 'text',
      text: { body: 'Hola' },
    }],
  });

  const firstResponse = createResponse();
  await handler(createPostRequest(payload), firstResponse);
  const retryResponse = createResponse();
  await handler(createPostRequest(payload), retryResponse);

  assert.equal(firstResponse.statusCode, 200);
  assert.equal(firstResponse.body, 'EVENT_RECEIVED');
  assert.equal(retryResponse.statusCode, 200);
  assert.equal(records.size, 1);
  assert.equal(processCalls, 1);
});

test('POST rejects an invalid signature without attempting persistence', async () => {
  const { handler, calls } = createHarness();
  const res = createResponse();

  await handler(createPostRequest(messagePayload({ messages: [] }), `sha256=${'0'.repeat(64)}`), res);

  assert.equal(res.statusCode, 401);
  assert.equal(calls.length, 0);
});

test('POST accepts the SUPABASEW-prefixed Vercel environment variables', async () => {
  const { handler } = createHarness({
    env: {
      WHATSAPP_VERIFY_TOKEN: env.WHATSAPP_VERIFY_TOKEN,
      META_APP_SECRET: env.META_APP_SECRET,
      SUPABASEW_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASEW_SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    },
  });
  const res = createResponse();

  await handler(createPostRequest({ object: 'whatsapp_business_account', entry: [] }), res);

  assert.equal(res.statusCode, 200);
});

test('POST accepts only the STORAGE_SUPABASE environment variables', async () => {
  const { handler } = createHarness({
    env: {
      WHATSAPP_VERIFY_TOKEN: env.WHATSAPP_VERIFY_TOKEN,
      META_APP_SECRET: env.META_APP_SECRET,
      STORAGE_SUPABASE_URL: 'https://example.supabase.co',
      STORAGE_SUPABASE_SERVICE_KEY: 'test-storage-service-key',
    },
  });
  const res = createResponse();

  await handler(createPostRequest({ object: 'whatsapp_business_account', entry: [] }), res);

  assert.equal(res.statusCode, 200);
});

test('POST reports event persistence failures instead of acknowledging the event', async () => {
  const { handler } = createHarness({ persistError: { code: 'DB_ERROR' } });
  const res = createResponse();

  await handler(createPostRequest(messagePayload({
    messages: [{
      id: 'wamid.persistence-error',
      from: '15551234567',
      timestamp: '1760000004',
      type: 'text',
      text: { body: 'Hola' },
    }],
  })), res);

  assert.equal(res.statusCode, 503);
  assert.equal(res.body, 'Event could not be stored');
});

test('POST returns an error when a delivery state cannot be persisted', async () => {
  const { handler } = createHarness({ statusError: { code: 'DB_ERROR' } });
  const res = createResponse();

  await handler(createPostRequest(messagePayload({
    statuses: [{
      id: 'wamid.failed-status',
      status: 'failed',
      timestamp: '1760000005',
    }],
  })), res);

  assert.equal(res.statusCode, 503);
});

test('POST acknowledges and does not retry a text message when the assistant is not configured', async () => {
  const { handler } = createHarness({ assistantResult: { status: 'not_configured' } });
  const res = createResponse();

  await handler(createPostRequest(messagePayload({
    messages: [{
      id: 'wamid.assistant-not-configured',
      from: '15551234567',
      timestamp: '1760000007',
      type: 'text',
      text: { body: 'Hola' },
    }],
  })), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'EVENT_RECEIVED');
});

test('POST acknowledges without retry when assistant state requires reconciliation', async () => {
  const { handler } = createHarness({ assistantResult: { status: 'review_required' } });
  const res = createResponse();

  await handler(createPostRequest(messagePayload({
    messages: [{
      id: 'wamid.review-required',
      from: '15551234567',
      timestamp: '1760000008',
      type: 'text',
      text: { body: 'Hola' },
    }],
  })), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body, 'EVENT_RECEIVED');
});
