import assert from 'node:assert/strict';
import test from 'node:test';
import { getAssistantEnvironment, processIncomingText } from './whatsapp-assistant.js';

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  WHATSAPP_ACCESS_TOKEN: 'test-whatsapp-token',
  WHATSAPP_PHONE_NUMBER_ID: 'test-phone-number-id',
  WHATSAPP_MESSAGING_ACCOUNT_ID: '1234567890123456',
  Gemini_API_Key: 'test-gemini-api-key',
};

function createSupabaseHarness({ automatedStatus = 'automated', existingMessages = [] } = {}) {
  const messages = [...existingMessages];
  const conversations = [{
    id: 1,
    whatsapp_number: '15551234567',
    automated_status: automatedStatus,
  }];
  let nextMessageId = Math.max(0, ...messages.map(message => message.id || 0)) + 1;
  let createdAt = Math.max(0, ...messages.map(message => message.created_at || 0));

  function applyUpdate(filters, values) {
    let updated = null;
    for (const row of messages) {
      if (Object.entries(filters).every(([key, value]) => row[key] === value)) {
        Object.assign(row, values);
        updated = row;
      }
    }
    return updated;
  }

  function queryBuilder(rows) {
    const filters = {};
    let orderBy = null;
    let limit = null;
    const builder = {
      eq(column, value) {
        filters[column] = value;
        return builder;
      },
      order(column, options) {
        orderBy = { column, ascending: options?.ascending !== false };
        return builder;
      },
      limit(count) {
        limit = count;
        return builder;
      },
      async maybeSingle() {
        return {
          data: rows.find(row =>
            Object.entries(filters).every(([key, value]) => row[key] === value)
          ) || null,
          error: null,
        };
      },
      then(resolve, reject) {
        try {
          let found = rows.filter(row =>
            Object.entries(filters).every(([key, value]) => row[key] === value)
          );
          if (orderBy) {
            found = [...found].sort((a, b) =>
              (a[orderBy.column] || 0) - (b[orderBy.column] || 0)
            );
            if (!orderBy.ascending) found.reverse();
          }
          if (limit !== null) found = found.slice(0, limit);
          resolve({ data: found, error: null });
        } catch (error) {
          reject(error);
        }
      },
    };
    return builder;
  }

  return {
    messages,
    from(table) {
      if (table === 'whatsapp_conversations') {
        return {
          select() {
            return queryBuilder(conversations);
          },
          insert(conversation) {
            const created = {
              id: conversations.length + 1,
              automated_status: 'automated',
              ...conversation,
            };
            conversations.push(created);
            return {
              select() {
                return {
                  single: async () => ({ data: created, error: null }),
                };
              },
            };
          },
        };
      }

      if (table === 'whatsapp_messages') {
        return {
          select() {
            return queryBuilder(messages);
          },
          insert(message) {
            const inserted = {
              id: nextMessageId++,
              created_at: ++createdAt,
              ...message,
            };
            const insertRow = () => {
              const duplicateMetaId = message.meta_message_id &&
                messages.some(item => item.meta_message_id === message.meta_message_id);
              const duplicateReply = message.reply_to_message_id &&
                messages.some(item =>
                  item.direction === 'outbound' &&
                  item.reply_to_message_id === message.reply_to_message_id
                );
              if (duplicateMetaId || duplicateReply) return false;
              messages.push(inserted);
              return true;
            };
            return {
              select() {
                return {
                  single: async () => {
                    if (!insertRow()) return { data: null, error: { code: '23505' } };
                    return { data: { id: inserted.id }, error: null };
                  },
                };
              },
              then(resolve, reject) {
                try {
                  if (!insertRow()) {
                    resolve({ error: { code: '23505' } });
                    return;
                  }
                  resolve({ error: null });
                } catch (error) {
                  reject(error);
                }
              },
            };
          },
          update(values) {
            const filters = {};
            const builder = {
              eq(column, value) {
                filters[column] = value;
                return builder;
              },
              select() {
                return {
                  maybeSingle: async () => {
                    const updated = applyUpdate(filters, values);
                    return { data: updated ? { id: updated.id } : null, error: null };
                  },
                };
              },
              then(resolve, reject) {
                try {
                  applyUpdate(filters, values);
                  resolve({ error: null });
                } catch (error) {
                  reject(error);
                }
              },
            };
            return builder;
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function mockSuccessfulFetch(requests, {
  graphStatus = 200,
  graphResponseBody,
  geminiResponse,
} = {}) {
  return async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url, init, body });

    if (url.includes('generativelanguage.googleapis.com')) {
      if (geminiResponse) return new Response(JSON.stringify(geminiResponse), { status: 200 });
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Atendemos de lunes a sábado.' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('graph.facebook.com') && body?.type === 'text') {
      if (graphStatus !== 200) {
        return new Response(graphResponseBody || '{}', {
          status: graphStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.reply-1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  };
}

function captureLogs() {
  const originalInfo = console.info;
  const originalError = console.error;
  const records = [];
  console.info = (...args) => records.push(args);
  console.error = (...args) => records.push(args);
  return {
    records,
    restore() {
      console.info = originalInfo;
      console.error = originalError;
    },
  };
}

function incomingMessage(id = 'wamid.incoming-1') {
  return {
    id,
    from: '15551234567',
    timestamp: '1760000000',
    type: 'text',
    text: { body: '¿Cuál es su horario?' },
  };
}

test('Gemini key names have deterministic priority and the requested model is default', () => {
  const config = getAssistantEnvironment({
    ...env,
    GEMINI_API_KEY: 'secondary-key',
    GEMINI_MODEL: '',
    AI_API_KEY: 'legacy-key',
    AI_MODEL: 'another-model',
  });

  assert.equal(config.geminiApiKey, env.Gemini_API_Key);
  assert.equal(config.geminiModel, 'gemini-3.5-flash-lite');
  assert.equal(getAssistantEnvironment({
    GEMINI_API_KEY: 'fallback-key',
    GEMINI_MODEL: 'explicit-model',
  }).geminiModel, 'explicit-model');
});

test('getAssistantEnvironment reads the configured WhatsApp Messaging Account ID', () => {
  const config = getAssistantEnvironment(env);

  assert.equal(config.whatsappMessagingAccountId, env.WHATSAPP_MESSAGING_ACCOUNT_ID);
  assert.notEqual(config.whatsappPhoneNumberId, '1454836857714079');
  assert.notEqual(config.whatsappMessagingAccountId, '1129795196632856');
});

test('shared STORAGE_SUPABASE credentials and GEMINI_API_KEY configure the assistant', () => {
  const config = getAssistantEnvironment({
    STORAGE_SUPABASE_URL: 'https://storage.example.supabase.co',
    STORAGE_SUPABASE_SERVICE_KEY: 'storage-service-role-key',
    WHATSAPP_ACCESS_TOKEN: 'test-whatsapp-token',
    WHATSAPP_PHONE_NUMBER_ID: 'test-phone-number-id',
    GEMINI_API_KEY: 'test-gemini-api-key',
  });

  assert.equal(config.supabaseUrl, 'https://storage.example.supabase.co');
  assert.equal(config.supabaseServiceRoleKey, 'storage-service-role-key');
  assert.equal(config.geminiApiKey, 'test-gemini-api-key');
});

test('a missing Gemini key still persists the inbound message as failed', async () => {
  const supabase = createSupabaseHarness();
  const result = await processIncomingText({
    env: { ...env, Gemini_API_Key: undefined, GEMINI_API_KEY: undefined },
    getSupabaseClient: () => supabase,
    message: incomingMessage('wamid.no-gemini-key'),
    delay: async () => {},
  });

  assert.equal(result.status, 'not_configured');
  assert.equal(supabase.messages[0].meta_message_id, 'wamid.no-gemini-key');
  assert.equal(supabase.messages[0].delivery_state, 'generation_failed');
});

test('incoming text uses the configured Gemini model, conversation context and persists the accepted reply', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness({
    existingMessages: [
      {
        id: 20,
        created_at: 1,
        conversation_id: 1,
        meta_message_id: 'wamid.history-in',
        direction: 'inbound',
        role: 'user',
        content: '¿Tienen impermeabilizantes?',
        delivery_state: 'received',
      },
      {
        id: 21,
        created_at: 2,
        conversation_id: 1,
        meta_message_id: 'wamid.history-out',
        direction: 'outbound',
        role: 'assistant',
        content: 'Sí, tenemos varias líneas publicadas.',
        delivery_state: 'sent',
      },
    ],
  });
  globalThis.fetch = mockSuccessfulFetch(requests);

  try {
    const result = await processIncomingText({
      env: { ...env, GEMINI_MODEL: 'gemini-3.5-flash-lite' },
      getSupabaseClient: () => supabase,
      message: incomingMessage(),
      delay: async () => {},
    });

    const geminiRequest = requests.find(request =>
      request.url.includes('generativelanguage.googleapis.com')
    );
    const graphReply = requests.find(request =>
      request.url.includes('graph.facebook.com') && request.body?.type === 'text'
    );
    const graphRequests = requests.filter(request =>
      request.url.includes('graph.facebook.com')
    );
    const inbound = supabase.messages.find(item => item.meta_message_id === 'wamid.incoming-1');
    const outbound = supabase.messages.find(item => item.meta_message_id === 'wamid.reply-1');

    assert.equal(result.status, 'replied');
    assert.equal(requests.filter(request =>
      request.url.includes('generativelanguage.googleapis.com')
    ).length, 1);
    assert.equal(graphRequests.length, 3);
    for (const request of graphRequests) {
      assert.equal(request.body.messaging_product, 'whatsapp');
      assert.equal(new Headers(request.init.headers).get('content-type'), 'application/json');
    }
    assert.equal(graphRequests[0].body.status, 'read');
    assert.equal('messaging_account_id' in graphRequests[0].body, false);
    assert.equal(graphRequests[1].body.status, 'read');
    assert.equal('messaging_account_id' in graphRequests[1].body, false);
    assert.match(geminiRequest.url, /models\/gemini-3\.5-flash-lite:generateContent$/);
    assert.equal(
      new Headers(geminiRequest.init.headers).get('x-goog-api-key'),
      env.Gemini_API_Key
    );
    assert.deepEqual(geminiRequest.body.contents, [
      { role: 'user', parts: [{ text: '¿Tienen impermeabilizantes?' }] },
      { role: 'model', parts: [{ text: 'Sí, tenemos varias líneas publicadas.' }] },
      { role: 'user', parts: [{ text: '¿Cuál es su horario?' }] },
    ]);
    assert.match(geminiRequest.body.systemInstruction.parts[0].text, /única fuente comercial autorizada/);
    assert.equal(
      graphReply.url,
      `https://graph.facebook.com/v23.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`
    );
    assert.deepEqual(graphReply.body, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '15551234567',
      messaging_account_id: env.WHATSAPP_MESSAGING_ACCOUNT_ID,
      type: 'text',
      text: {
        preview_url: false,
        body: 'Atendemos de lunes a sábado.',
      },
    });
    assert.equal(inbound.delivery_state, 'completed');
    assert.equal(outbound.content, 'Atendemos de lunes a sábado.');
    assert.equal(outbound.reply_to_message_id, 'wamid.incoming-1');
    assert.equal(outbound.meta_message_id, 'wamid.reply-1');
    assert.equal(outbound.delivery_state, 'sent');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a missing or invalid Messaging Account ID prevents all Graph API requests', async () => {
  for (const messagingAccountId of [undefined, 'not-a-numeric-id']) {
    const originalFetch = globalThis.fetch;
    const requests = [];
    const supabase = createSupabaseHarness();
    globalThis.fetch = async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response('{}', { status: 200 });
    };

    try {
      const result = await processIncomingText({
        env: { ...env, WHATSAPP_MESSAGING_ACCOUNT_ID: messagingAccountId },
        getSupabaseClient: () => supabase,
        message: incomingMessage(`wamid.missing-messaging-account-${String(messagingAccountId)}`),
        delay: async () => {},
      });

      assert.equal(result.status, 'not_configured');
      assert.equal(requests.some(request => request.url.includes('graph.facebook.com')), false);
      assert.equal(supabase.messages.some(item => item.direction === 'outbound'), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  }
});

test('a duplicate Meta message is not generated or sent twice', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  globalThis.fetch = mockSuccessfulFetch(requests);

  try {
    const first = await processIncomingText({
      env,
      getSupabaseClient: () => supabase,
      message: incomingMessage('wamid.duplicate-1'),
      delay: async () => {},
    });
    const duplicate = await processIncomingText({
      env,
      getSupabaseClient: () => supabase,
      message: incomingMessage('wamid.duplicate-1'),
      delay: async () => {},
    });

    assert.equal(first.status, 'replied');
    assert.equal(duplicate.status, 'duplicate');
    assert.equal(requests.filter(item => item.url.includes('generativelanguage')).length, 1);
    assert.equal(requests.filter(item => item.body?.type === 'text').length, 1);
    assert.equal(supabase.messages.filter(item => item.direction === 'outbound').length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('concurrent deliveries claim one inbound and generate only one logical reply', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  globalThis.fetch = mockSuccessfulFetch(requests);

  try {
    const results = await Promise.all([
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.concurrent-1'),
        delay: async () => {},
      }),
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.concurrent-1'),
        delay: async () => {},
      }),
    ]);

    assert.deepEqual(results.map(result => result.status).sort(), ['replied', 'review_required']);
    assert.equal(requests.filter(item =>
      item.url.includes('generativelanguage.googleapis.com')
    ).length, 1);
    assert.equal(requests.filter(item =>
      item.url.includes('graph.facebook.com') && item.body?.type === 'text'
    ).length, 1);
    assert.equal(supabase.messages.filter(item =>
      item.direction === 'outbound' &&
      item.reply_to_message_id === 'wamid.concurrent-1'
    ).length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a failed Gemini request keeps the inbound message and a webhook retry can resume it', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  let geminiAttempts = 0;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url, init, body });

    if (url.includes('generativelanguage.googleapis.com')) {
      geminiAttempts += 1;
      if (geminiAttempts === 1) return new Response('{}', { status: 503 });
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Con gusto te ayudo.' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('graph.facebook.com') && body?.type === 'text') {
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.retry-reply' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  };

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.retry-incoming'),
        delay: async () => {},
      }),
      error => error.code === 'GEMINI_API_ERROR' && error.statusCode === 503
    );
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'generation_failed');

    const retry = await processIncomingText({
      env,
      getSupabaseClient: () => supabase,
      message: incomingMessage('wamid.retry-incoming'),
      delay: async () => {},
    });

    assert.equal(retry.status, 'replied');
    assert.equal(geminiAttempts, 2);
    assert.equal(supabase.messages.filter(item => item.direction === 'inbound').length, 1);
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').content, '¿Cuál es su horario?');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const [name, status, code] of [
  ['404 model', 404, 'GEMINI_MODEL_NOT_FOUND'],
  ['401 authentication', 401, 'GEMINI_AUTH_ERROR'],
  ['429 quota', 429, 'GEMINI_QUOTA_EXCEEDED'],
]) {
  test(`Gemini ${name} errors are structured and retain the inbound message`, async () => {
    const originalFetch = globalThis.fetch;
    const supabase = createSupabaseHarness();
    globalThis.fetch = async input => String(input).includes('generativelanguage')
      ? new Response('{}', { status })
      : new Response('{}', { status: 200 });

    try {
      await assert.rejects(
        processIncomingText({
          env,
          getSupabaseClient: () => supabase,
          message: incomingMessage(`wamid.error-${status}`),
          delay: async () => {},
        }),
        error => error.code === code && error.statusCode === status
      );
      assert.equal(supabase.messages.filter(item => item.direction === 'inbound').length, 1);
      assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'generation_failed');
      assert.equal(supabase.messages.some(item => item.direction === 'outbound'), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

test('an empty Gemini response is rejected without sending an empty WhatsApp message', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  globalThis.fetch = mockSuccessfulFetch(requests, { geminiResponse: { candidates: [] } });

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.empty-reply'),
        delay: async () => {},
      }),
      error => error.code === 'GEMINI_EMPTY_RESPONSE'
    );
    assert.equal(supabase.messages.filter(item => item.direction === 'inbound').length, 1);
    assert.equal(requests.some(item => item.body?.type === 'text'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a Gemini timeout is reported with a stable code and leaves the inbound message intact', async () => {
  const originalFetch = globalThis.fetch;
  const supabase = createSupabaseHarness();
  globalThis.fetch = async input => {
    if (String(input).includes('generativelanguage')) {
      throw new DOMException('Timed out', 'TimeoutError');
    }
    return new Response('{}', { status: 200 });
  };

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.timeout'),
        delay: async () => {},
      }),
      error => error.code === 'GEMINI_TIMEOUT'
    );
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'generation_unknown');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a Graph API 5xx persists the reply and marks its send result unknown', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  globalThis.fetch = mockSuccessfulFetch(requests, { graphStatus: 500 });

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.graph-error'),
        delay: async () => {},
      }),
      error => error.code === 'GRAPH_SEND_UNKNOWN' && error.statusCode === 500
    );

    const inbound = supabase.messages.find(item => item.meta_message_id === 'wamid.graph-error');
    const outbound = supabase.messages.find(item => item.direction === 'outbound');
    assert.equal(inbound.delivery_state, 'send_unknown');
    assert.equal(outbound.delivery_state, 'send_unknown');
    assert.equal(outbound.content, 'Atendemos de lunes a sábado.');
    assert.equal(outbound.reply_to_message_id, 'wamid.graph-error');
    assert.equal(outbound.meta_message_id, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a Graph API 400 logs Meta error fields without credentials or full phone numbers', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  const logs = captureLogs();
  globalThis.fetch = mockSuccessfulFetch(requests, {
    graphStatus: 400,
    graphResponseBody: JSON.stringify({
      error: {
        message: 'Invalid request for +15551234567 with test-whatsapp-token',
        type: 'OAuthException',
        code: 100,
        error_subcode: 33,
        fbtrace_id: 'trace-123',
      },
    }),
  });

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.graph-400'),
        delay: async () => {},
      }),
      error => error.code === 'GRAPH_SEND_REJECTED' && error.statusCode === 400
    );

    const record = logs.records
      .map(args => args[1])
      .find(entry => entry?.stage === 'graph_send_rejected');
    assert.equal(record.httpStatus, 400);
    assert.equal(record.metaError.code, 100);
    assert.equal(record.metaError.error_subcode, 33);
    assert.equal(record.metaError.type, 'OAuthException');
    assert.match(record.metaError.message, /Invalid request/);
    assert.doesNotMatch(record.metaError.message, /15551234567|test-whatsapp-token/);
    assert.equal(record.metaError.fbtrace_id, 'trace-123');
    assert.equal(record.incomingMessageId, 'wamid.graph-400');
    assert.equal(record.phoneNumberId, env.WHATSAPP_PHONE_NUMBER_ID);
    assert.equal(record.messagingAccountId, env.WHATSAPP_MESSAGING_ACCOUNT_ID);
    assert.match(record.attemptId, /^[0-9a-f-]{36}$/);
    assert.ok(record.attemptStartedAt);
    assert.equal(record.endpoint, 'https://graph.facebook.com/v23.0/{phoneNumberId}/messages');
    assert.equal(record.method, 'POST');

    const serializedLogs = JSON.stringify(logs.records);
    assert.doesNotMatch(serializedLogs, /test-whatsapp-token|test-service-role-key|test-gemini-api-key/);
    assert.doesNotMatch(serializedLogs, /15551234567/);
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'send_rejected');
    assert.equal(supabase.messages.find(item => item.direction === 'outbound').delivery_state, 'rejected');
  } finally {
    logs.restore();
    globalThis.fetch = originalFetch;
  }
});

test('a rejected send retry reuses its persisted Gemini reply and stores Meta message ID', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  let graphStatus = 400;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url, init, body });
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Respuesta guardada.' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('graph.facebook.com') && body?.type === 'text') {
      if (graphStatus === 400) {
        return new Response(JSON.stringify({ error: { code: 100, message: 'Rejected' } }), {
          status: graphStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.retried-reply' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
  };

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.reuse-reply'),
        delay: async () => {},
      }),
      error => error.code === 'GRAPH_SEND_REJECTED'
    );
    graphStatus = 200;

    const retry = await processIncomingText({
      env,
      getSupabaseClient: () => supabase,
      message: incomingMessage('wamid.reuse-reply'),
      delay: async () => {},
    });

    const textRequests = requests.filter(item =>
      item.url.includes('graph.facebook.com') && item.body?.type === 'text'
    );
    const outbound = supabase.messages.find(item => item.direction === 'outbound');
    const inbound = supabase.messages.find(item => item.direction === 'inbound');
    assert.equal(retry.status, 'replied');
    assert.equal(requests.filter(item =>
      item.url.includes('generativelanguage.googleapis.com')
    ).length, 1);
    assert.equal(textRequests.length, 2);
    assert.deepEqual(textRequests.map(item => item.body.text.body), [
      'Respuesta guardada.',
      'Respuesta guardada.',
    ]);
    assert.equal(supabase.messages.filter(item => item.direction === 'outbound').length, 1);
    assert.equal(outbound.meta_message_id, 'wamid.retried-reply');
    assert.equal(outbound.delivery_state, 'sent');
    assert.equal(inbound.delivery_state, 'completed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a timeout after a send attempt is not automatically resent', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(init.body) : null;
    requests.push({ url, init, body });
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'Respuesta incierta.' }] } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('graph.facebook.com') && body?.type === 'text') {
      throw new DOMException('Timed out', 'TimeoutError');
    }
    return new Response('{}', { status: 200 });
  };

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.send-timeout'),
        delay: async () => {},
      }),
      error => error.code === 'GRAPH_SEND_UNKNOWN'
    );

    const retry = await processIncomingText({
      env,
      getSupabaseClient: () => supabase,
      message: incomingMessage('wamid.send-timeout'),
      delay: async () => {},
    });

    assert.equal(retry.status, 'review_required');
    assert.equal(requests.filter(item =>
      item.url.includes('generativelanguage.googleapis.com')
    ).length, 1);
    assert.equal(requests.filter(item =>
      item.url.includes('graph.facebook.com') && item.body?.type === 'text'
    ).length, 1);
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'send_unknown');
    assert.equal(supabase.messages.find(item => item.direction === 'outbound').delivery_state, 'send_unknown');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a non-JSON Meta rejection is logged without reading or exposing the response body', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  const supabase = createSupabaseHarness();
  const logs = captureLogs();
  globalThis.fetch = mockSuccessfulFetch(requests, {
    graphStatus: 400,
    graphResponseBody: '<html>internal proxy details</html>',
  });

  try {
    await assert.rejects(
      processIncomingText({
        env,
        getSupabaseClient: () => supabase,
        message: incomingMessage('wamid.non-json-error'),
        delay: async () => {},
      }),
      error => error.code === 'GRAPH_SEND_REJECTED' && error.statusCode === 400
    );
    const record = logs.records
      .map(args => args[1])
      .find(entry => entry?.stage === 'graph_send_rejected');
    assert.equal(record.responseFormat, 'non_json');
    assert.equal(JSON.stringify(record).includes('internal proxy details'), false);
  } finally {
    logs.restore();
    globalThis.fetch = originalFetch;
  }
});
