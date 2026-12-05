import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createOpenAIRoutes } from './routes/openai.js';
import { createAdminRoutes, type ServerMeta } from './routes/admin.js';
import { AuthManager } from './antigravity/auth.js';
import { accountMonitor } from './antigravity/monitor.js';

export function createApp(meta: ServerMeta, webRoot = path.resolve(process.cwd(), 'dist/web')): Hono {
    const app = new Hono();

    app.get('/health', (c) => c.json({ ok: true, uptimeSeconds: Math.floor((Date.now() - meta.startedAt) / 1000) }));

    app.get('/oauth2callback', async (c) => {
        const code = c.req.query('code');
        const state = c.req.query('state');
        const error = c.req.query('error');
        try {
            await AuthManager.completeOAuthCallback({ code, state, error });
            void accountMonitor.refresh(true);
            return c.html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Signed In - Risu Antigravity</title>
<style>body{background:#18181b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.card{background:#252528;border:1px solid #3f3f46;border-radius:14px;padding:28px 32px;max-width:420px;text-align:center}
a{color:#60a5fa;text-decoration:none}</style></head>
<body><div class="card"><h2>Google Account Connected</h2><p>You can close this tab or return to the dashboard.</p><p><a href="/">Return to Dashboard</a></p></div>
<script>setTimeout(() => { window.location.href = '/'; }, 1200);</script></body></html>`);
        } catch (err: any) {
            const msg = err?.message || 'Login failed.';
            return c.html(
                `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Login Failed</title>
<style>body{background:#18181b;color:#f4f4f5;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.card{background:#252528;border:1px solid #7f1d1d;border-radius:14px;padding:28px 32px;max-width:420px;text-align:center}
a{color:#60a5fa}</style></head>
<body><div class="card"><h2>Sign-in Failed</h2><p>${msg.replace(/[<>&]/g, '')}</p><p><a href="/">Back to Dashboard</a></p></div></body></html>`,
                400,
            );
        }
    });

    app.route('/v1', createOpenAIRoutes());
    app.route('/api/admin', createAdminRoutes(meta));

    const relativeWebRoot = path.relative(process.cwd(), webRoot) || '.';
    app.use('/*', serveStatic({ root: relativeWebRoot }));

    app.get('*', async (c) => {
        try {
            const html = await fs.readFile(path.join(webRoot, 'index.html'), 'utf8');
            return c.html(html);
        } catch {
            return c.text('Web dashboard not built. Run "npm run build:web" first.', 404);
        }
    });

    return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
    const port = Number(process.env.PORT || 6002);
    const host = process.env.HOST || '127.0.0.1';
    const meta: ServerMeta = { port, host, startedAt: Date.now() };
    const app = createApp(meta);

    serve({ fetch: app.fetch, port, hostname: host }, (info) => {
        console.log(`Risu Antigravity Proxy listening on http://${host}:${info.port}`);
        console.log(`OpenAI Base URL: http://localhost:${info.port}/v1`);
        void accountMonitor.refresh();
    });
}
