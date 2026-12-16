import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const scrypt = promisify(scryptCallback);
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const LOGIN_ATTEMPT_WINDOW = 15 * 60_000;
const REGISTER_ATTEMPT_WINDOW = 60 * 60_000;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DEFAULT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'http://localhost:5181',
  'http://127.0.0.1:5181',
  'https://git-happens.junioraccelerator.org',
];
const loginAttempts = new Map();
const registrationAttempts = new Map();
let poolPromise;
let sqlitePromise;
let pool;
let sqlite;
let schemaPromise;

export class AuthUnavailableError extends Error {}

function json(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function allowedOrigins() {
  const configured = process.env.AUTH_ALLOWED_ORIGINS || process.env.ALLOWED_ORIGINS;
  return new Set((configured ? configured.split(',') : DEFAULT_ORIGINS).map((value) => value.trim()).filter(Boolean));
}

export function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (allowedOrigins().has(origin)) return true;

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const protocol = req.headers['x-forwarded-proto'] || (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  const normalizedHost = String(host || '').split(',')[0].trim();
  const normalizedProtocol = String(protocol).split(',')[0].trim();
  return !!normalizedHost && origin === `${normalizedProtocol}://${normalizedHost}`;
}

export function applyAuthCors(req, res) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function getCookieName(req) {
  return process.env.NODE_ENV === 'production' ||
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
    ? '__Host-egress_session'
    : 'egress_session';
}

function parseCookies(header = '') {
  const cookies = new Map();
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator > 0) cookies.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return cookies;
}

function sessionCookie(req, token) {
  const secure = getCookieName(req).startsWith('__Host-') ? '; Secure' : '';
  return `${getCookieName(req)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure}`;
}

function clearSessionCookie(req) {
  const secure = getCookieName(req).startsWith('__Host-') ? '; Secure' : '';
  return `${getCookieName(req)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

async function getDatabase() {
  if (!process.env.DATABASE_URL?.trim()) {
    if (process.env.NODE_ENV === 'production') {
      throw new AuthUnavailableError('Автентикацията не е настроена: липсва DATABASE_URL.');
    }
    if (!sqlitePromise) {
      sqlitePromise = import('better-sqlite3').then(({ default: Database }) => {
        const path = resolve(process.env.AUTH_SQLITE_PATH || fileURLToPath(new URL('../api/data/egress.sqlite', import.meta.url)));
        mkdirSync(dirname(path), { recursive: true });
        sqlite = new Database(path);
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(`
          CREATE TABLE IF NOT EXISTS egress_users (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
          CREATE TABLE IF NOT EXISTS egress_sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES egress_users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
          );
          CREATE INDEX IF NOT EXISTS egress_sessions_expires_at_idx ON egress_sessions (expires_at);
        `);
        return {
          query(sql, values = []) {
            const statement = sqlite.prepare(sql.replace(/\$\d+/g, '?'));
            const params = values.map((value) => value instanceof Date ? value.toISOString() : value);
            return statement.reader
              ? { rows: statement.all(...params) }
              : { rows: [], ...statement.run(...params) };
          },
        };
      }).catch((error) => {
        sqlitePromise = undefined;
        throw error;
      });
    }
    return sqlitePromise;
  }

  if (!poolPromise) {
    poolPromise = import('pg').then(({ Pool }) => new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      connectionTimeoutMillis: 5_000,
    })).then((database) => {
      pool = database;
      return database;
    }).catch((error) => {
      poolPromise = undefined;
      throw error;
    });
  }
  const database = await poolPromise;
  if (!schemaPromise) {
    schemaPromise = database.query(`
      CREATE TABLE IF NOT EXISTS egress_users (
        id text PRIMARY KEY,
        name varchar(80) NOT NULL,
        email varchar(254) NOT NULL UNIQUE,
        password_hash text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS egress_sessions (
        token_hash char(64) PRIMARY KEY,
        user_id text NOT NULL REFERENCES egress_users(id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS egress_sessions_expires_at_idx ON egress_sessions (expires_at);
    `).catch((error) => {
      schemaPromise = undefined;
      throw error;
    });
  }
  await schemaPromise;
  return database;
}

export async function closeAuthDatabase() {
  if (sqlite) {
    sqlite.close();
    sqlite = undefined;
  }
  if (pool) {
    await pool.end();
    pool = undefined;
  }
  sqlitePromise = undefined;
  poolPromise = undefined;
  schemaPromise = undefined;
}

async function readJsonBody(req) {
  if (req.body !== undefined) {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(raw, 'utf8') > 16_384) throw Object.assign(new Error('Заявката е твърде голяма.'), { status: 413 });
    try {
      const body = typeof req.body === 'object' && req.body !== null ? req.body : JSON.parse(raw || '{}');
      if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error();
      return body;
    } catch {
      throw Object.assign(new Error('Невалидно тяло на заявката.'), { status: 400 });
    }
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16_384) throw Object.assign(new Error('Заявката е твърде голяма.'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error();
    return body;
  } catch {
    throw Object.assign(new Error('Невалидно тяло на заявката.'), { status: 400 });
  }
}

function validateCredentials(name, email, password) {
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 80) {
    return 'Името трябва да съдържа между 1 и 80 символа.';
  }
  if (typeof email !== 'string' || email.length > 254 || !EMAIL_PATTERN.test(email.trim())) {
    return 'Въведете валиден имейл адрес.';
  }
  const length = typeof password === 'string' ? Array.from(password).length : 0;
  if (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH) {
    return `Паролата трябва да съдържа между ${PASSWORD_MIN_LENGTH} и ${PASSWORD_MAX_LENGTH} символа.`;
  }
  return null;
}

export function validateRegistration(body) {
  return validateCredentials(body?.name, body?.email, body?.password);
}

function passwordBytes(password) {
  return Buffer.from(password, 'utf8');
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const derived = await scrypt(passwordBytes(password), salt, 64, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt$32768$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt' || parts[1] !== '32768' || parts[2] !== '8' || parts[3] !== '1') return false;
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = await scrypt(passwordBytes(password), salt, expected.length, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(actual, expected);
}

function attemptKey(req) {
  const socketIp = req.socket?.remoteAddress;
  const proxyHops = process.env.TRUST_PROXY_HOPS === undefined
    ? 1
    : Math.max(0, Number(process.env.TRUST_PROXY_HOPS) || 0);
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((part) => part.trim()).filter(Boolean);
  if (proxyHops > 0 && forwarded.length >= proxyHops) return forwarded[forwarded.length - proxyHops];
  return socketIp || req.headers['x-real-ip'] || 'unknown';
}

function consumeAttempt(attemptsByClient, req, limit, windowMs) {
  const now = Date.now();
  const key = attemptKey(req);
  const entries = (attemptsByClient.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
  if (entries.length >= limit) {
    attemptsByClient.set(key, entries);
    return true;
  }
  entries.push(now);
  attemptsByClient.set(key, entries);
  if (attemptsByClient.size > 5000) {
    for (const [client, timestamps] of attemptsByClient) {
      if (!timestamps.some((timestamp) => now - timestamp < windowMs)) attemptsByClient.delete(client);
    }
  }
  return false;
}

async function createSession(pool, req, res, user) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await pool.query('INSERT INTO egress_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [tokenHash(token), user.id, expiresAt]);
  res.setHeader('Set-Cookie', sessionCookie(req, token));
  json(res, 200, { user: { id: user.id, name: user.name, email: user.email } });
}

export async function getAuthenticatedUser(req) {
  const token = parseCookies(req.headers.cookie).get(getCookieName(req));
  if (!token || token.length > 128) return null;
  const pool = await getDatabase();
  const result = await pool.query(
    `SELECT u.id, u.name, u.email
     FROM egress_sessions s
     JOIN egress_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [tokenHash(token), new Date()],
  );
  return result.rows[0] || null;
}

export function sendAuthError(res, error) {
  if (error instanceof AuthUnavailableError) return json(res, 503, { error: error.message });
  if (error?.code === 'ECONNREFUSED' || error?.code === 'ENOTFOUND' || error?.code === 'ETIMEDOUT') {
    console.error('Authentication database connection failed:', error);
    return json(res, 503, { error: 'Услугата за вход временно не е достъпна.' });
  }
  if (error?.status) return json(res, error.status, { error: error.message });
  console.error('Authentication request failed:', error);
  return json(res, 500, { error: 'Възникна вътрешна грешка. Опитайте отново.' });
}

export async function handleAuth(action, req, res) {
  applyAuthCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  const isMe = action === 'me' && req.method === 'GET';
  if (!isMe && req.method !== 'POST') return json(res, 405, { error: 'Методът не е разрешен.' }, { Allow: action === 'me' ? 'GET, OPTIONS' : 'POST, OPTIONS' });
  if (!isAllowedOrigin(req) && !(isMe && !req.headers.origin)) {
    return json(res, 403, { error: 'Заявката е от неразрешен източник.' });
  }

  try {
    if (isMe) {
      const user = await getAuthenticatedUser(req);
      return json(res, 200, { user });
    }
    if (action === 'register') {
      const body = await readJsonBody(req);
      const error = validateRegistration(body);
      if (error) return json(res, 400, { error });
      if (consumeAttempt(registrationAttempts, req, 5, REGISTER_ATTEMPT_WINDOW)) {
        return json(res, 429, { error: 'Твърде много опити за регистрация. Опитайте отново след час.' });
      }
      const name = body.name.trim();
      const email = body.email.trim().toLowerCase();
      const pool = await getDatabase();
      const passwordHash = await hashPassword(body.password);
      const user = { id: randomUUID(), name, email };
      try {
        await pool.query(
          'INSERT INTO egress_users (id, name, email, password_hash) VALUES ($1, $2, $3, $4)',
          [user.id, user.name, user.email, passwordHash],
        );
      } catch (error) {
        if (error.code === '23505' || error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
          return json(res, 409, { error: 'Този имейл вече е регистриран. Влезте в профила си.' });
        }
        throw error;
      }
      return await createSession(pool, req, res, user);
    }
    if (action === 'login') {
      const body = await readJsonBody(req);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (email.length > 254 || !EMAIL_PATTERN.test(email) || password.length === 0 || Array.from(password).length > PASSWORD_MAX_LENGTH) {
        return json(res, 400, { error: 'Въведете валиден имейл и парола.' });
      }
      if (consumeAttempt(loginAttempts, req, 10, LOGIN_ATTEMPT_WINDOW)) {
        return json(res, 429, { error: 'Твърде много опити за вход. Изчакайте 15 минути и опитайте отново.' });
      }
      const pool = await getDatabase();
      const result = await pool.query('SELECT id, name, email, password_hash FROM egress_users WHERE email = $1', [email]);
      const user = result.rows[0];
      let valid = false;
      if (user) {
        valid = await verifyPassword(password, user.password_hash);
      } else {
        await scrypt(passwordBytes(password), Buffer.alloc(16), 64, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
      }
      if (!user || !valid) return json(res, 401, { error: 'Имейлът или паролата са неправилни.' });
      loginAttempts.delete(attemptKey(req));
      return await createSession(pool, req, res, user);
    }
    if (action === 'logout') {
      const token = parseCookies(req.headers.cookie).get(getCookieName(req));
      if (token && token.length <= 128) {
        const pool = await getDatabase();
        await pool.query('DELETE FROM egress_sessions WHERE token_hash = $1', [tokenHash(token)]);
      }
      res.setHeader('Set-Cookie', clearSessionCookie(req));
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Маршрутът не е намерен.' });
  } catch (error) {
    return sendAuthError(res, error);
  }
}

export async function requireAuthenticatedUser(req, res) {
  if (!isAllowedOrigin(req)) {
    json(res, 403, { error: 'Заявката е от неразрешен източник.' });
    return null;
  }
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) json(res, 401, { error: 'Влезте в профила си, за да използвате тази услуга.' });
    return user;
  } catch (error) {
    sendAuthError(res, error);
    return null;
  }
}
