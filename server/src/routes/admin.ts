import { Hono } from 'hono';
import { storage, migrateProxyConfig, type ProxyConfig } from '../store/storage.js';
import { AuthManager } from '../antigravity/auth.js';
import { AccountManager } from '../antigravity/accounts.js';
import { accountMonitor } from '../antigravity/monitor.js';
import { accountRouter } from '../antigravity/router.js';
import { MODELS } from '../antigravity/models.js';
import { formatAccountTier } from '../antigravity/tiers.js';
import { AppEvent, eventEmitter } from '../shared/events.js';
import type { RoutingMode } from '../shared/types.js';

export interface ServerMeta {
    port: number;
    host: string;
    startedAt: number;
}

export function createAdminRoutes(meta: ServerMeta): Hono {
    const app = new Hono();

    async function buildStatusPayload() {
        const [authState, monitorState] = await Promise.all([
            AccountManager.read(),
            Promise.resolve(accountMonitor.getState()),
        ]);
        const now = Date.now();
        const accounts = authState.accounts.map((acc) => {
            const expiresMs = Date.parse(acc.expiresAt);
            const expiresInMs = Number.isFinite(expiresMs) ? Math.max(0, expiresMs - now) : 0;
            const { accessToken: _a, refreshToken: _r, ...summary } = acc;
            return {
                ...summary,
                tierLabel: formatAccountTier(acc),
                expiresInMs,
            };
        });
        const activeAccount = accounts.find((a) => a.id === authState.activeAccountId) || null;
        return {
            loggedIn: Boolean(activeAccount),
            activeAccountId: authState.activeAccountId,
            activeAccount,
            accounts,
            routing: authState.routing || { mode: 'manual', excludedAccountIds: [] },
            routingStatus: accountRouter.getStatus(),
            statuses: monitorState.statuses,
            monitorError: monitorState.error,
            server: {
                port: meta.port,
                host: meta.host,
                uptimeSeconds: Math.floor((now - meta.startedAt) / 1000),
            },
        };
    }

    app.get('/status', async (c) => {
        return c.json(await buildStatusPayload());
    });

    app.post('/refresh', async (c) => {
        await accountMonitor.refresh(true);
        return c.json(await buildStatusPayload());
    });

    app.post('/auth/login', async (c) => {
        const body = await c.req.json<{ redirectUri?: string }>().catch(() => ({} as { redirectUri?: string }));
        const hostHeader = c.req.header('host') || `localhost:${meta.port}`;
        const proto = c.req.header('x-forwarded-proto') || 'http';
        const redirectUri = body.redirectUri || `${proto}://${hostHeader}/oauth2callback`;
        const session = AuthManager.startOAuthLogin(redirectUri);
        return c.json(session);
    });

    app.post('/auth/callback', async (c) => {
        try {
            const body = await c.req.json<{ url?: string; code?: string; state?: string }>();
            const accountId = body.url
                ? await AuthManager.completeOAuthFromUrl(body.url)
                : await AuthManager.completeOAuthCallback({ code: body.code, state: body.state });
            await accountMonitor.refresh(true);
            return c.json({ ok: true, accountId, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'OAuth callback failed.' }, 400);
        }
    });

    app.post('/auth/token', async (c) => {
        try {
            const body = await c.req.json<{ refreshToken?: string }>();
            const accountId = await AuthManager.loginWithRefreshToken(body.refreshToken || '');
            await accountMonitor.refresh(true);
            return c.json({ ok: true, accountId, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Token login failed.' }, 400);
        }
    });

    app.post('/auth/refresh', async (c) => {
        try {
            const body = await c.req.json<{ accountId?: string }>().catch(() => ({} as { accountId?: string }));
            await AuthManager.getAccessToken(body.accountId, true);
            await accountMonitor.refresh(true);
            return c.json({ ok: true, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Token refresh failed.' }, 400);
        }
    });

    app.post('/auth/logout', async (c) => {
        try {
            const body = await c.req.json<{ accountId?: string }>().catch(() => ({} as { accountId?: string }));
            await AuthManager.logout(body.accountId);
            await accountMonitor.refresh();
            return c.json({ ok: true, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Logout failed.' }, 400);
        }
    });

    app.post('/accounts/activate', async (c) => {
        try {
            const { accountId } = await c.req.json<{ accountId: string }>();
            await AccountManager.activate(accountId);
            await accountMonitor.refresh();
            return c.json({ ok: true, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Failed to activate account.' }, 400);
        }
    });

    app.put('/accounts/routing', async (c) => {
        try {
            const body = await c.req.json<{ mode?: RoutingMode; accountId?: string; included?: boolean }>();
            if (body.mode) {
                await AccountManager.setRoutingMode(body.mode);
            }
            if (body.accountId !== undefined && body.included !== undefined) {
                await AccountManager.setRoutingIncluded(body.accountId, body.included);
            }
            await accountMonitor.refresh();
            return c.json({ ok: true, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Failed to update routing.' }, 400);
        }
    });

    app.get('/config', async (c) => {
        const config = await storage.readConfig();
        return c.json({ config, models: MODELS });
    });

    app.put('/config', async (c) => {
        try {
            const incoming = await c.req.json<Partial<ProxyConfig> & { clearApiKey?: boolean }>();
            const saved = await storage.updateConfig((current) => {
                const next: ProxyConfig = {
                    ...current,
                    requests: {
                        ...current.requests,
                        ...(incoming.requests || {}),
                    },
                };
                if (incoming.clearApiKey) {
                    delete next.apiKey;
                } else if (typeof incoming.apiKey === 'string') {
                    const trimmed = incoming.apiKey.trim();
                    if (trimmed) next.apiKey = trimmed;
                    else delete next.apiKey;
                }
                return migrateProxyConfig(next);
            });
            return c.json({ ok: true, config: saved });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Failed to save configuration.' }, 400);
        }
    });

    app.get('/backup', async (c) => {
        const backup = await storage.exportBackup();
        return c.json(backup);
    });

    app.post('/backup', async (c) => {
        try {
            const body = await c.req.json();
            const result = await storage.importBackup(body);
            eventEmitter.emit(AppEvent.BACKUP_RESTORE);
            await accountMonitor.refresh(true);
            return c.json({ ok: true, config: result.config, status: await buildStatusPayload() });
        } catch (err: any) {
            return c.json({ ok: false, error: err?.message || 'Backup import failed.' }, 400);
        }
    });

    return app;
}
