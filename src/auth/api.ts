export type AuthUser = {
  id: string;
  name: string;
  email: string;
};

const configuredApiUrl = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
const API_URL = (configuredApiUrl || (import.meta.env.DEV
  ? `${window.location.protocol}//${window.location.hostname}:8787`
  : '')).replace(/\/+$/, '');

async function request(path: string, method: 'GET' | 'POST', body?: object): Promise<{ user: AuthUser | null }> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/auth/${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Няма връзка с услугата за вход. Проверете настройката и опитайте отново.');
  }

  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || 'Заявката не беше успешна. Опитайте отново.');
  return data;
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const result = await request('me', 'GET');
  return result.user;
}

export async function register(name: string, email: string, password: string): Promise<AuthUser> {
  const result = await request('register', 'POST', { name, email, password });
  if (!result.user) throw new Error('Регистрацията не върна потребителски профил.');
  return result.user;
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const result = await request('login', 'POST', { email, password });
  if (!result.user) throw new Error('Входът не върна потребителски профил.');
  return result.user;
}

export async function logout(): Promise<void> {
  await request('logout', 'POST');
}
