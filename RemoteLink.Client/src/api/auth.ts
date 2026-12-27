import axios from 'axios';

const TOKEN_KEY = 'rl_token';
const listeners = new Set<() => void>();

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

function setToken(token: string | null): void {
  if (token === null) sessionStorage.removeItem(TOKEN_KEY);
  else sessionStorage.setItem(TOKEN_KEY, token);
  listeners.forEach((listener) => listener());
}

export function onTokenChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const signOut = () => setToken(null);

export async function login(password: string): Promise<'ok' | 'wrong-password' | 'unreachable'> {
  try {
    const { data } = await axios.post('/api/auth/login', { password });
    setToken(data.token);
    return 'ok';
  } catch (error) {
    return axios.isAxiosError(error) && error.response?.status === 401 ? 'wrong-password' : 'unreachable';
  }
}
