import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/src/index.js';
import { storage } from '../server/src/store/storage.js';

describe('HTTP Routes (/v1 and /api/admin)', () => {
    let tmpDir = '';
    const originalDir = path.resolve(process.cwd(), 'data');

    beforeEach(async () => {
        tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'risu-ag-routes-'));
        storage.setDataDir(tmpDir);
    });

    afterEach(async () => {
        storage.setDataDir(originalDir);
        if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it('serves /v1/models with CORS and enforces optional local API key', async () => {
        const app = createApp({ port: 6002, host: '127.0.0.1', startedAt: Date.now() }, path.join(tmpDir, 'web'));

        // No API key set -> open access
        const res1 = await app.request('/v1/models');
        assert.equal(res1.status, 200);
        assert.equal(res1.headers.get('access-control-allow-origin'), '*');
        const body1 = (await res1.json()) as any;
        assert.ok(body1.data.some((m: any) => m.id === 'antigravity-chat'));

        // Set API key via /api/admin/config
        const putRes = await app.request('/api/admin/config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ apiKey: 'my-secret' }),
        });
        assert.equal(putRes.status, 200);

        // Unauthorized without Bearer token
        const res2 = await app.request('/v1/models');
        assert.equal(res2.status, 401);

        // Authorized with Bearer token
        const res3 = await app.request('/v1/models', {
            headers: { Authorization: 'Bearer my-secret' },
        });
        assert.equal(res3.status, 200);
    });

    it('returns admin status and supports backup round-trip', async () => {
        const app = createApp({ port: 6002, host: '127.0.0.1', startedAt: Date.now() }, path.join(tmpDir, 'web'));

        const statusRes = await app.request('/api/admin/status');
        assert.equal(statusRes.status, 200);
        const statusBody = (await statusRes.json()) as any;
        assert.equal(statusBody.loggedIn, false);
        assert.equal(statusBody.server.port, 6002);

        const backupRes = await app.request('/api/admin/backup');
        assert.equal(backupRes.status, 200);
        const backup = await backupRes.json();

        const restoreRes = await app.request('/api/admin/backup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(backup),
        });
        assert.equal(restoreRes.status, 200);
    });
});
