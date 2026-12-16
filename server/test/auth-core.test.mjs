import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { closeAuthDatabase, handleAuth, requireAuthenticatedUser, validateRegistration } from '../auth-core.mjs';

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

test('registration validation checks name, email, and password limits', () => {
  assert.equal(validateRegistration({ name: 'Иван', email: 'ivan@example.com', password: 'evacuation-pass' }), null);
  assert.match(validateRegistration({ name: '   ', email: 'ivan@example.com', password: 'evacuation-pass' }), /името/i);
  assert.match(validateRegistration({ name: 'Иван', email: 'not-an-email', password: 'evacuation-pass' }), /имейл/i);
  assert.match(validateRegistration({ name: 'Иван', email: 'ivan@example.com', password: 'short' }), /паролата/i);
  assert.match(validateRegistration({ name: 'Иван', email: 'ivan@example.com', password: 'x'.repeat(129) }), /паролата/i);
});

test('session check returns an unauthenticated user without trusting browser storage', async () => {
  const req = { method: 'GET', headers: { origin: 'http://localhost:5173', host: 'localhost:8787' } };
  const res = responseRecorder();
  await handleAuth('me', req, res);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { user: null });
  assert.equal(res.headers['Access-Control-Allow-Credentials'], 'true');
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('session check allows the alternate local frontend port', async () => {
  const req = { method: 'GET', headers: { origin: 'http://127.0.0.1:5181', host: '127.0.0.1:8787' } };
  const res = responseRecorder();
  await handleAuth('me', req, res);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { user: null });
  assert.equal(res.headers['Access-Control-Allow-Origin'], 'http://127.0.0.1:5181');
});

test('same-origin session check also works when the browser omits Origin on GET', async () => {
  const res = responseRecorder();
  await handleAuth('me', { method: 'GET', headers: { host: 'app.example' } }, res);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json(), { user: null });
});

test('protected API helper rejects requests without a session cookie', async () => {
  const req = { headers: { origin: 'http://localhost:5173' } };
  const res = responseRecorder();
  assert.equal(await requireAuthenticatedUser(req, res), null);
  assert.equal(res.status, 401);
});

test('authentication rejects untrusted request origins', async () => {
  const req = { method: 'POST', headers: { origin: 'https://untrusted.example' } };
  const res = responseRecorder();
  await handleAuth('register', req, res);
  assert.equal(res.status, 403);
  assert.match(res.json().error, /източник/i);
});

test('local SQLite supports real registration, login, persistent sessions, and logout', async () => {
  const keys = ['AUTH_ALLOWED_ORIGINS', 'AUTH_SQLITE_PATH', 'DATABASE_URL', 'NODE_ENV', 'TRUST_PROXY_HOPS'];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const directory = mkdtempSync(join(tmpdir(), 'egress-auth-'));
  const databasePath = join(directory, 'auth.sqlite');
  Object.assign(process.env, {
    AUTH_ALLOWED_ORIGINS: 'http://localhost:5173',
    AUTH_SQLITE_PATH: databasePath,
    DATABASE_URL: '',
    NODE_ENV: 'test',
    TRUST_PROXY_HOPS: '0',
  });
  const request = (method, body, cookie) => ({
    method,
    headers: {
      origin: 'http://localhost:5173',
      host: 'localhost:8787',
      ...(cookie ? { cookie } : {}),
    },
    socket: { remoteAddress: '127.0.0.1' },
    body,
  });

  try {
    const registration = responseRecorder();
    await handleAuth('register', request('POST', {
      name: 'Тест Потребител',
      email: 'smoke@example.test',
      password: 'evacuation-secure-123',
    }), registration);
    assert.equal(registration.status, 200);
    assert.deepEqual(registration.json().user, {
      id: registration.json().user.id,
      name: 'Тест Потребител',
      email: 'smoke@example.test',
    });
    const { default: Database } = await import('better-sqlite3');
    const store = new Database(databasePath);
    const stored = store.prepare('SELECT password_hash FROM egress_users WHERE email = ?').get('smoke@example.test');
    store.close();
    assert.match(stored.password_hash, /^scrypt\$/);
    assert.notEqual(stored.password_hash, 'evacuation-secure-123');

    const duplicate = responseRecorder();
    await handleAuth('register', request('POST', {
      name: 'Друг Потребител',
      email: 'SMOKE@example.test',
      password: 'evacuation-secure-123',
    }), duplicate);
    assert.equal(duplicate.status, 409);

    const badLogin = responseRecorder();
    await handleAuth('login', request('POST', { email: 'smoke@example.test', password: 'incorrect-password' }), badLogin);
    assert.equal(badLogin.status, 401);

    const login = responseRecorder();
    await handleAuth('login', request('POST', { email: 'smoke@example.test', password: 'evacuation-secure-123' }), login);
    assert.equal(login.status, 200);
    const cookie = login.headers['Set-Cookie'].split(';')[0];

    await closeAuthDatabase();
    const session = responseRecorder();
    await handleAuth('me', { method: 'GET', headers: { cookie, host: 'localhost:8787' } }, session);
    assert.deepEqual(session.json().user, registration.json().user);

    const logout = responseRecorder();
    await handleAuth('logout', request('POST', {}, cookie), logout);
    assert.equal(logout.status, 200);
    assert.match(logout.headers['Set-Cookie'], /Max-Age=0/);

    const expiredSession = responseRecorder();
    await handleAuth('me', { method: 'GET', headers: { cookie, host: 'localhost:8787' } }, expiredSession);
    assert.deepEqual(expiredSession.json(), { user: null });
  } finally {
    await closeAuthDatabase();
    rmSync(directory, { recursive: true, force: true });
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
