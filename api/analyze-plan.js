// Vercel serverless function: proxies uploaded plan images to Anthropic or Gemini.
// Keeps the AI API key server-side (never exposed to the browser).
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Redis } from '@upstash/redis';
import { analyzePlanWithAI, getAIConfig } from '../server/ai-provider.mjs';
import { isAllowedOrigin, requireAuthenticatedUser } from '../server/auth-core.mjs';

const MAX_IMAGE_B64 = 6_500_000;
const DEFAULT_DAILY_LIMIT_PER_CLIENT = 40;
const DEFAULT_DAILY_LIMIT_TOTAL = 400;

const RESERVE_DAILY_QUOTA_SCRIPT = `
local ipCount = tonumber(redis.call('GET', KEYS[1]) or '0')
local globalCount = tonumber(redis.call('GET', KEYS[2]) or '0')
local ipLimit = tonumber(ARGV[1])
local globalLimit = tonumber(ARGV[2])
local ttl = tonumber(ARGV[3])

if globalCount >= globalLimit then return 2 end
if ipCount >= ipLimit then return 1 end

if redis.call('INCR', KEYS[1]) == 1 then redis.call('EXPIRE', KEYS[1], ttl) end
if redis.call('INCR', KEYS[2]) == 1 then redis.call('EXPIRE', KEYS[2], ttl) end
return 0
`;

let rateLimitStore;

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  return res.end(JSON.stringify(body));
}

export function isAllowedAnalyzeOrigin(origin, configuredOrigins = process.env.AUTH_ALLOWED_ORIGINS || process.env.ALLOWED_ORIGINS || '') {
  if (typeof origin !== 'string' || !origin) return false;
  return new Set(configuredOrigins.split(',').map((value) => value.trim()).filter(Boolean)).has(origin);
}

function applyAnalyzeCors(req, res) {
  const origin = req.headers?.origin;
  if (!isAllowedAnalyzeOrigin(origin) && !isAllowedOrigin(req)) return false;

  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  return true;
}

export function getVercelClientIp(req) {
  // Vercel overwrites X-Forwarded-For at its edge; ignore all other caller-supplied IP headers.
  const forwardedFor = req.headers?.['x-forwarded-for'];
  if (typeof forwardedFor !== 'string' || forwardedFor.includes(',')) return null;
  const ip = forwardedFor.trim();
  return isIP(ip) ? ip : null;
}

function positiveLimit(value, fallback, name) {
  if (value === undefined || value.trim() === '') return fallback;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error(`Invalid ${name}`);
  return limit;
}

function getRateLimitStore() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) throw new Error('Shared Redis rate limiting is not configured');
  if (!rateLimitStore) rateLimitStore = new Redis({ url, token });
  return rateLimitStore;
}

export async function reserveDailyQuota(ip, {
  redis,
  now = Date.now(),
  perIpLimit = positiveLimit(process.env.DAILY_LIMIT_PER_CLIENT, DEFAULT_DAILY_LIMIT_PER_CLIENT, 'DAILY_LIMIT_PER_CLIENT'),
  globalLimit = positiveLimit(process.env.DAILY_LIMIT_TOTAL, DEFAULT_DAILY_LIMIT_TOTAL, 'DAILY_LIMIT_TOTAL'),
} = {}) {
  if (!isIP(ip)) throw new Error('A valid client IP is required for rate limiting');

  const instant = new Date(now);
  const day = instant.toISOString().slice(0, 10);
  const expiresAt = Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth(), instant.getUTCDate() + 1);
  const retryAfterSeconds = Math.max(1, Math.ceil((expiresAt - now) / 1000));
  const hashedIp = createHash('sha256').update(ip).digest('hex');
  const prefix = `egress:analyze-plan:daily:${day}`;
  const rawResult = await (redis || getRateLimitStore()).eval(
    RESERVE_DAILY_QUOTA_SCRIPT,
    [`${prefix}:ip:${hashedIp}`, `${prefix}:global`],
    [perIpLimit, globalLimit, retryAfterSeconds],
  );
  const result = rawResult === 0 || rawResult === '0' ? 0
    : rawResult === 1 || rawResult === '1' ? 1
      : rawResult === 2 || rawResult === '2' ? 2
        : -1;

  if (result === 0) return { allowed: true, retryAfterSeconds };
  if (result === 1) return { allowed: false, scope: 'ip', retryAfterSeconds };
  if (result === 2) return { allowed: false, scope: 'global', retryAfterSeconds };
  throw new Error('Unexpected shared rate-limit response');
}

export async function handleAnalyzePlan(req, res, {
  authenticate = requireAuthenticatedUser,
  reserveQuota = reserveDailyQuota,
} = {}) {
  if (!applyAnalyzeCors(req, res)) {
    return sendJson(res, 403, { error: 'Заявката е от неразрешен източник.' }, { Vary: 'Origin' });
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST, OPTIONS' });
  }

  const user = await authenticate(req, res);
  if (!user) return;

  const { provider, apiKey, model } = getAIConfig();

  if (!apiKey) {
    return sendJson(res, 503, {
      error: `AI услугата не е настроена (липсва ${provider === 'gemini' ? 'GEMINI_API_KEY' : 'ANTHROPIC_API_KEY'}).`,
    });
  }

  let body;
  try {
    body =
      typeof req.body === 'object' ? req.body : JSON.parse(req.body || '{}');
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Невалидно тяло на заявката.' }));
  }

  const { image, floor = 0 } = body;

  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
  if (!m) {
    return sendJson(res, 400, { error: 'Невалидно изображение.' });
  }
  if (m[2].length > MAX_IMAGE_B64) {
    return sendJson(res, 413, { error: 'Изображението е твърде голямо.' });
  }

  const ip = getVercelClientIp(req);
  if (!ip) {
    return sendJson(res, 503, { error: 'AI услугата временно не е достъпна.' });
  }

  let quota;
  try {
    quota = await reserveQuota(ip);
  } catch (error) {
    console.error('Analyze-plan shared rate limiter failed:', error instanceof Error ? error.name : 'unknown error');
    return sendJson(res, 503, { error: 'AI услугата временно не е достъпна.' });
  }
  if (!quota.allowed) {
    const message = quota.scope === 'global'
      ? 'Дневният лимит на AI услугата е изчерпан. Опитайте отново утре.'
      : 'Дневният лимит за този адрес е изчерпан. Опитайте отново утре.';
    return sendJson(res, 429, { error: message }, { 'Retry-After': String(quota.retryAfterSeconds) });
  }

  const floorNum =
    Number.isInteger(floor) && floor >= 0 && floor < 20 ? floor : 0;

  try {
    const result = await analyzePlanWithAI({
      provider,
      apiKey,
      model,
      mime: m[1],
      b64: m[2],
      floor: floorNum,
    });
    return sendJson(res, 200, result);
  } catch (e) {
    if (!e.status) console.error('AI analysis failed:', e);
    const status = e.status || 502;
    return sendJson(res, status, { error: e.message || 'AI услугата върна грешка.' });
  }
}

export default function handler(req, res) {
  return handleAnalyzePlan(req, res);
}