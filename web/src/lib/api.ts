import type { AdminStatus, ModelInfo, ProxyConfig, RoutingMode } from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as any)?.error || `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

export const adminApi = {
  getStatus: () => requestJson<AdminStatus>('/api/admin/status'),
  refreshAll: () => requestJson<AdminStatus>('/api/admin/refresh', { method: 'POST' }),
  startLogin: (redirectUri?: string) =>
    requestJson<{ authUrl: string; state: string; redirectUri: string }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ redirectUri }),
    }),
  completeCallbackUrl: (url: string) =>
    requestJson<{ ok: boolean; accountId: string; status: AdminStatus }>('/api/admin/auth/callback', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  loginWithRefreshToken: (refreshToken: string) =>
    requestJson<{ ok: boolean; accountId: string; status: AdminStatus }>('/api/admin/auth/token', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }),
  refreshToken: (accountId?: string) =>
    requestJson<{ ok: boolean; status: AdminStatus }>('/api/admin/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    }),
  logout: (accountId?: string) =>
    requestJson<{ ok: boolean; status: AdminStatus }>('/api/admin/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    }),
  activateAccount: (accountId: string) =>
    requestJson<{ ok: boolean; status: AdminStatus }>('/api/admin/accounts/activate', {
      method: 'POST',
      body: JSON.stringify({ accountId }),
    }),
  updateRouting: (payload: { mode?: RoutingMode; accountId?: string; included?: boolean }) =>
    requestJson<{ ok: boolean; status: AdminStatus }>('/api/admin/accounts/routing', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getConfig: () => requestJson<{ config: ProxyConfig; models: ModelInfo[] }>('/api/admin/config'),
  saveConfig: (payload: Partial<ProxyConfig> & { clearApiKey?: boolean }) =>
    requestJson<{ ok: boolean; config: ProxyConfig }>('/api/admin/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  exportBackup: () => requestJson<any>('/api/admin/backup'),
  importBackup: (backup: unknown) =>
    requestJson<{ ok: boolean; config: ProxyConfig; status: AdminStatus }>('/api/admin/backup', {
      method: 'POST',
      body: JSON.stringify(backup),
    }),
};
