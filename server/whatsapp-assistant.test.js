import assert from 'node:assert/strict';
import test from 'node:test';
import { getAssistantEnvironment, processIncomingText } from './whatsapp-assistant.js';

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
  WHATSAPP_ACCESS_TOKEN: 'test-whatsapp-token',
  WHATSAPP_PHONE_NUMBER_ID: 'test-phone-number-id',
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
            return {
              select() {
                return {
                  single: async () => {
                    messages.push(inserted);
                    return { data: { id: inserted.id }, error: null };
                  },
                };
              },
              then(resolve, reject) {
                try {
                  if (messages.some(item => item.meta_message_id === message.meta_message_id)) {
                    resolve({ error: { code: '23505' } });
                    return;
                  }
                  messages.push(inserted);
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

function mockSuccessfulFetch(requests, { graphStatus = 200, geminiResponse } = {}) {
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
      if (graphStatus !== 200) return new Response('{}', { status: graphStatus });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.reply-1' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 200 });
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
  assert.equal(supabase.messages[0].delivery_state, 'failed');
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
    const inbound = supabase.messages.find(item => item.meta_message_id === 'wamid.incoming-1');
    const outbound = supabase.messages.find(item => item.meta_message_id === 'wamid.reply-1');

    assert.equal(result.status, 'replied');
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
    assert.match(graphReply.url, /\/test-phone-number-id\/messages$/);
    assert.equal(graphReply.body.text.body, 'Atendemos de lunes a sábado.');
    assert.equal(inbound.delivery_state, 'ai_generated');
    assert.equal(outbound.content, 'Atendemos de lunes a sábado.');
    assert.equal(outbound.meta_message_id, 'wamid.reply-1');
    assert.equal(outbound.delivery_state, 'sent');
  } finally {
    globalThis.fetch = originalFetch;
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
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'failed');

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
      assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'failed');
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
    assert.equal(supabase.messages.find(item => item.direction === 'inbound').delivery_state, 'failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a Graph API failure persists the generated outbound message and marks it failed', async () => {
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
      error => error.code === 'GRAPH_API_ERROR' && error.statusCode === 500
    );

    const inbound = supabase.messages.find(item => item.meta_message_id === 'wamid.graph-error');
    const outbound = supabase.messages.find(item => item.direction === 'outbound');
    assert.equal(inbound.delivery_state, 'failed');
    assert.equal(outbound.delivery_state, 'failed');
    assert.equal(outbound.content, 'Atendemos de lunes a sábado.');
    assert.equal(outbound.meta_message_id, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
