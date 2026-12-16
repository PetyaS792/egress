import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePlanWithAI, getAIConfig } from '../ai-provider.mjs';

const request = {
  apiKey: 'test-secret',
  model: 'test-model',
  mime: 'image/png',
  b64: 'cGxhbg==',
  floor: 2,
};

async function withFetch(mockFetch, run) {
  const previousFetch = globalThis.fetch;
  const previousLog = console.error;
  globalThis.fetch = mockFetch;
  console.error = () => {};
  try {
    return await run();
  } finally {
    globalThis.fetch = previousFetch;
    console.error = previousLog;
  }
}

test('AI provider configuration normalizes explicit values and preserves automatic selection', () => {
  assert.deepEqual(
    getAIConfig({
      AI_PROVIDER: '  GeMiNi ',
      GEMINI_API_KEY: 'gemini-key',
      GEMINI_MODEL: ' gemini-test ',
      ANTHROPIC_API_KEY: 'anthropic-key',
    }),
    { provider: 'gemini', apiKey: 'gemini-key', model: 'gemini-test' },
  );
  assert.deepEqual(
    getAIConfig({ GEMINI_API_KEY: 'gemini-key' }),
    { provider: 'gemini', apiKey: 'gemini-key', model: 'gemini-3.5-flash-lite' },
  );
  assert.deepEqual(
    getAIConfig({ AI_PROVIDER: 'unknown', ANTHROPIC_API_KEY: 'anthropic-key' }),
    { provider: 'anthropic', apiKey: 'anthropic-key', model: 'claude-sonnet-5-5' },
  );
});

test('Gemini requests use the shared schema prompt and return the established response shape', async () => {
  await withFetch(async (url, options) => {
    assert.match(url, /models\/test-model:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], request.apiKey);
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.match(body.systemInstruction.parts[0].text, /JSON Schema exactly/);
    assert.deepEqual(body.contents[0].parts[0].inlineData, { mimeType: 'image/png', data: 'cGxhbg==' });
    return {
      ok: true,
      json: async () => ({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"rooms":[]}' }] } }],
        modelVersion: 'gemini-response-model',
      }),
    };
  }, async () => {
    assert.deepEqual(
      await analyzePlanWithAI({ ...request, provider: 'gemini' }),
      { plan: { rooms: [] }, model: 'gemini-response-model' },
    );
  });
});

test('MAX_TOKENS and truncated model output return safe, distinct errors', async () => {
  await withFetch(async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"truncated":' }] } }],
    }),
  }), async () => {
    await assert.rejects(
      analyzePlanWithAI({ ...request, provider: 'gemini' }),
      (error) => error.status === 422 && /твърде сложен/.test(error.message),
    );
  });

  await withFetch(async () => ({
    ok: true,
    json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"truncated":' }] } }] }),
  }), async () => {
    await assert.rejects(
      analyzePlanWithAI({ ...request, provider: 'gemini' }),
      (error) => error.status === 502 && !error.message.includes('truncated'),
    );
  });

  await withFetch(async () => ({
    ok: true,
    json: async () => ({ stop_reason: 'max_tokens', content: [] }),
  }), async () => {
    await assert.rejects(
      analyzePlanWithAI({ ...request, provider: 'anthropic' }),
      (error) => error.status === 422 && /твърде сложен/.test(error.message),
    );
  });
});

test('provider error bodies stay in server logs and never reach clients', async () => {
  let logged = '';
  await withFetch(async () => ({
    ok: false,
    status: 500,
    text: async () => 'provider diagnostic with test-secret',
  }), async () => {
    const previousLog = console.error;
    console.error = (...parts) => { logged = parts.join(' '); };
    try {
      await assert.rejects(
        analyzePlanWithAI({ ...request, provider: 'anthropic' }),
        (error) => error.status === 502 && !error.message.includes('provider diagnostic') && !error.message.includes(request.apiKey),
      );
    } finally {
      console.error = previousLog;
    }
  });
  assert.match(logged, /provider diagnostic/);
  assert.equal(logged.includes(request.apiKey), false);
});

test('provider timeouts return a safe gateway timeout', async () => {
  await withFetch(async () => {
    throw Object.assign(new Error('private network detail'), { name: 'TimeoutError' });
  }, async () => {
    await assert.rejects(
      analyzePlanWithAI({ ...request, provider: 'anthropic' }),
      (error) => error.status === 504 && !error.message.includes('private network detail'),
    );
  });
});
