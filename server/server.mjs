// API server for authentication and optional server-side AI plan analysis.
import http from 'node:http';
import { analyzePlanWithAI, getAIConfig } from './ai-provider.mjs';
import { applyAuthCors, handleAuth, requireAuthenticatedUser } from './auth-core.mjs';

const PORT = Number(process.env.PORT) || 8787;
const { provider: PROVIDER, apiKey: API_KEY, model: MODEL } = getAIConfig();
const MAX_BODY = 9 * 1024 * 1024;       // request body, bytes
const MAX_IMAGE_B64 = 6_500_000;        // Anthropic accepts images up to 5 MB (~6.7M base64 chars)
const RATE_LIMIT = 8;                   // analyses per minute per client
const DAILY_PER_CLIENT = Number(process.env.DAILY_LIMIT_PER_CLIENT) || 40;
const DAILY_TOTAL = Number(process.env.DAILY_LIMIT_TOTAL) || 400;   // hard ceiling on what the key can be charged per day
// How many reverse proxies stand in front of this server (each appends to X-Forwarded-For). 0 = none, use the socket address.
const TRUST_PROXY_HOPS = process.env.TRUST_PROXY_HOPS === undefined ? 1 : Math.max(0, Number(process.env.TRUST_PROXY_HOPS) || 0);
const hits = new Map();

/**
 * The caller's address. Each trusted proxy appends the address it saw to X-Forwarded-For, so the real client
 * is the Nth entry counted from the RIGHT. Entries further left are written by the client itself and must not be trusted
 * (taking the first one lets anybody dodge the limits just by sending a different header every time).
 */
export function clientIp(req) {
  const socketIp = req.socket.remoteAddress || 'unknown';
  if (TRUST_PROXY_HOPS < 1) return socketIp;
  const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length >= TRUST_PROXY_HOPS ? parts[parts.length - TRUST_PROXY_HOPS] : socketIp;
}

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60_000)) hits.delete(k);
  return recent.length > RATE_LIMIT;
}

// Daily budget, counted only for requests that are about to reach the AI (junk requests do not eat it).
const today = () => new Date().toISOString().slice(0, 10);
let daily = { day: today(), total: 0, perIp: new Map() };

/** Reserves one analysis for `ip`. Returns null if allowed, otherwise 'day' (this client) or 'total' (everybody). */
function reserveDaily(ip) {
  if (daily.day !== today()) daily = { day: today(), total: 0, perIp: new Map() };
  if (daily.total >= DAILY_TOTAL || daily.perIp.size > 50_000) return 'total';
  const n = daily.perIp.get(ip) || 0;
  if (n >= DAILY_PER_CLIENT) return 'day';
  daily.perIp.set(ip, n + 1);
  daily.total++;
  return null;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function analyze(image, floor, ip) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(image || '');
  if (!m) throw Object.assign(new Error('Невалидно изображение.'), { status: 400 });
  if (m[2].length > MAX_IMAGE_B64) throw Object.assign(new Error('Изображението е твърде голямо.'), { status: 413 });
  const over = reserveDaily(ip);
  if (over)
    throw Object.assign(
      new Error(over === 'total' ? 'Дневният лимит на AI услугата е изчерпан - опитай утре или начертай плана ръчно.' : 'Дневният лимит за този адрес е изчерпан - опитай утре или начертай плана ръчно.'),
      { status: 429 },
    );
  return analyzePlanWithAI({
    provider: PROVIDER,
    apiKey: API_KEY,
    model: MODEL,
    mime: m[1],
    b64: m[2],
    floor,
  });
}

http.createServer(async (req, res) => {
  const path = (req.url || '').split('?')[0];
  const authAction = /^\/auth\/(register|login|me|logout)$/.exec(path)?.[1];
  if (authAction) {
    return handleAuth(authAction, req, res);
  }

  applyAuthCors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && (path === '/' || path === '/health')) return send(res, 200, { ok: true, ai: !!API_KEY });

  if (req.method === 'POST' && path === '/analyze-plan') {
    const user = await requireAuthenticatedUser(req, res);
    if (!user) return;
    if (!API_KEY) return send(res, 503, { error: `AI услугата не е настроена (липсва ${PROVIDER === 'gemini' ? 'GEMINI_API_KEY' : 'ANTHROPIC_API_KEY'}).` });
    const ip = clientIp(req);
    if (rateLimited(ip)) return send(res, 429, { error: 'Твърде много заявки - изчакай минута.' });
    try {
      const body = JSON.parse(await readBody(req));
      const floor = Number.isInteger(body.floor) && body.floor >= 0 && body.floor < 20 ? body.floor : 0;
      send(res, 200, await analyze(body.image, floor, ip));
    } catch (e) {
      const status = e instanceof SyntaxError ? 400 : e.status || (e.name === 'TimeoutError' ? 504 : 500);
      if (!e.status) console.error(e);
      send(res, status, { error: e.name === 'TimeoutError' ? 'AI отне твърде дълго - опитай пак.' : e.status ? e.message : 'Вътрешна грешка.' });
    }
    return;
  }
  send(res, 404, { error: 'Not found' });
}).listen(PORT, '0.0.0.0', () => console.log(`egress-api on :${PORT} (${PROVIDER}, model ${MODEL}, key ${API_KEY ? 'set' : 'MISSING'})`));
