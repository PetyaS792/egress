import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getVercelClientIp,
  handleAnalyzePlan,
  isAllowedAnalyzeOrigin,
  reserveDailyQuota,
} from '../../api/analyze-plan.js';
import { TOOL } from '../prompt.mjs';

function responseRecorder() {
  const headers = {};
  return {
    headers,
    status: 0,
    body: '',
    setHeader(name, value) { headers[name] = value; },
    writeHead(status, values = {}) {
      this.status = status;
      Object.assign(headers, values);
    },
    end(body = '') { this.body = body; },
    json() { return this.body ? JSON.parse(this.body) : null; },
  };
}

async function withEnv(values, run) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('analyze-plan origins require an exact environment allowlist match', () => {
  const allowed = 'https://egress-kappa.vercel.app,https://app.example';
  assert.equal(isAllowedAnalyzeOrigin('https://egress-kappa.vercel.app', allowed), true);
  assert.equal(isAllowedAnalyzeOrigin('https://egress-kappa.vercel.app.attacker.example', allowed), false);
  assert.equal(isAllowedAnalyzeOrigin('https://app.example.evil', allowed), false);
  assert.equal(isAllowedAnalyzeOrigin(undefined, allowed), false);
  assert.equal(isAllowedAnalyzeOrigin('https://app.example', ''), false);
});

test('analyze-plan rejects an unauthorized origin with 403 before authentication', async () => {
  await withEnv({ AUTH_ALLOWED_ORIGINS: 'https://app.example', ALLOWED_ORIGINS: '' }, async () => {
    let authenticated = false;
    const res = responseRecorder();
    await handleAnalyzePlan(
      { method: 'POST', headers: { origin: 'https://attacker.example' } },
      res,
      {
        authenticate: async () => { authenticated = true; return { id: 'user' }; },
        reserveQuota: async () => ({ allowed: true }),
      },
    );
    assert.equal(res.status, 403);
    assert.equal(authenticated, false);
    assert.equal(res.headers['Access-Control-Allow-Origin'], undefined);
    assert.equal(res.json().error, 'Заявката е от неразрешен източник.');
  });
});

test('analyze-plan allows its own deployment origin when it is absent from the allowlist', async () => {
  await withEnv({ AUTH_ALLOWED_ORIGINS: '', ALLOWED_ORIGINS: '' }, async () => {
    const res = responseRecorder();
    await handleAnalyzePlan(
      {
        method: 'OPTIONS',
        headers: {
          origin: 'https://preview-egress.example',
          'x-forwarded-host': 'preview-egress.example',
          'x-forwarded-proto': 'https',
        },
      },
      res,
    );
    assert.equal(res.status, 204);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'https://preview-egress.example');

    const denied = responseRecorder();
    await handleAnalyzePlan(
      {
        method: 'OPTIONS',
        headers: {
          origin: 'https://attacker.example',
          'x-forwarded-host': 'preview-egress.example',
          'x-forwarded-proto': 'https',
        },
      },
      denied,
    );
    assert.equal(denied.status, 403);
  });
});

test('analyze-plan responds 429 and Retry-After when the shared daily quota is exhausted', async () => {
  await withEnv({
    AUTH_ALLOWED_ORIGINS: 'https://app.example',
    ALLOWED_ORIGINS: '',
    AI_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'test-only-key',
  }, async () => {
    const res = responseRecorder();
    await handleAnalyzePlan(
      {
        method: 'POST',
        headers: {
          origin: 'https://app.example',
          'x-forwarded-for': '203.0.113.12',
        },
        body: { image: 'data:image/png;base64,QQ==', floor: 0 },
      },
      res,
      {
        authenticate: async () => ({ id: 'user' }),
        reserveQuota: async () => ({ allowed: false, scope: 'global', retryAfterSeconds: 120 }),
      },
    );
    assert.equal(res.status, 429);
    assert.equal(res.headers['Access-Control-Allow-Origin'], 'https://app.example');
    assert.equal(res.headers['Access-Control-Allow-Credentials'], 'true');
    assert.equal(res.headers['Retry-After'], '120');
    assert.deepEqual(Object.keys(res.json()), ['error']);
  });
});

test('analyze-plan preserves the AI success response format', async () => {
  await withEnv({
    AUTH_ALLOWED_ORIGINS: 'https://app.example',
    ALLOWED_ORIGINS: '',
    AI_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'test-only-key',
  }, async () => {
    const previousFetch = globalThis.fetch;
    const plan = { rooms: [], exits: [] };
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'https://api.anthropic.com/v1/messages');
      assert.equal(options.headers['x-api-key'], 'test-only-key');
      return {
        ok: true,
        json: async () => ({
          content: [{ type: 'tool_use', name: TOOL.name, input: plan }],
          model: 'test-model',
        }),
      };
    };
    try {
      const res = responseRecorder();
      await handleAnalyzePlan(
        {
          method: 'POST',
          headers: {
            origin: 'https://app.example',
            'x-forwarded-for': '203.0.113.12',
          },
          body: { image: 'data:image/png;base64,QQ==', floor: 0 },
        },
        res,
        {
          authenticate: async () => ({ id: 'user' }),
          reserveQuota: async () => ({ allowed: true, retryAfterSeconds: 100 }),
        },
      );
      assert.equal(res.status, 200);
      assert.deepEqual(res.json(), { plan, model: 'test-model' });
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});

test('analyze-plan fails closed with 503 when shared Redis is not configured', async () => {
  await withEnv({
    AUTH_ALLOWED_ORIGINS: 'https://app.example',
    ALLOWED_ORIGINS: '',
    AI_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'test-only-key',
    UPSTASH_REDIS_REST_URL: undefined,
    UPSTASH_REDIS_REST_TOKEN: undefined,
  }, async () => {
    const res = responseRecorder();
    await handleAnalyzePlan(
      {
        method: 'POST',
        headers: {
          origin: 'https://app.example',
          'x-forwarded-for': '203.0.113.12',
        },
        body: { image: 'data:image/png;base64,QQ==', floor: 0 },
      },
      res,
      { authenticate: async () => ({ id: 'user' }) },
    );
    assert.equal(res.status, 503);
    assert.deepEqual(Object.keys(res.json()), ['error']);
  });
});

test('client IP extraction accepts only a single Vercel-forwarded address', () => {
  assert.equal(
    getVercelClientIp({
      headers: {
        'x-forwarded-for': '203.0.113.12',
        'x-real-ip': '198.51.100.8',
      },
      socket: { remoteAddress: '192.0.2.1' },
    }),
    '203.0.113.12',
  );
  assert.equal(getVercelClientIp({ headers: { 'x-forwarded-for': '203.0.113.12, 198.51.100.8' } }), null);
  assert.equal(getVercelClientIp({ headers: { 'x-real-ip': '203.0.113.12' } }), null);
  assert.equal(getVercelClientIp({ headers: {} }), null);
});

test('daily quota atomically enforces per-IP and global limits with hashed IP keys', async () => {
  const counts = new Map();
  const redis = {
    async eval(_script, keys, args) {
      const [ipLimit, globalLimit] = args;
      const ipCount = counts.get(keys[0]) || 0;
      const globalCount = counts.get(keys[1]) || 0;
      if (globalCount >= globalLimit) return 2;
      if (ipCount >= ipLimit) return 1;
      counts.set(keys[0], ipCount + 1);
      counts.set(keys[1], globalCount + 1);
      return 0;
    },
  };
  const options = {
    redis,
    now: Date.UTC(2026, 11, 7, 12),
    perIpLimit: 2,
    globalLimit: 3,
  };

  assert.deepEqual(await reserveDailyQuota('203.0.113.12', options), { allowed: true, retryAfterSeconds: 43200 });
  assert.deepEqual(await reserveDailyQuota('203.0.113.12', options), { allowed: true, retryAfterSeconds: 43200 });
  assert.deepEqual(await reserveDailyQuota('203.0.113.12', options), { allowed: false, scope: 'ip', retryAfterSeconds: 43200 });
  assert.deepEqual(await reserveDailyQuota('198.51.100.8', options), { allowed: true, retryAfterSeconds: 43200 });
  assert.deepEqual(await reserveDailyQuota('192.0.2.4', options), { allowed: false, scope: 'global', retryAfterSeconds: 43200 });
  assert.equal([...counts.keys()].some((key) => key.includes('203.0.113.12')), false);
});
