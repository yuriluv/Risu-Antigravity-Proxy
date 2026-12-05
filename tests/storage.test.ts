import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FileStorage } from '../server/src/store/storage.js';
import { RequestType } from '../server/src/shared/types.js';

describe('FileStorage & Backup', () => {
    it('saves/loads config and auth with 0600 permissions and restores backups', async () => {
        const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'risu-ag-test-'));
        try {
            const store = new FileStorage(tmpDir);

            await store.writeConfig({
                version: 3,
                apiKey: 'local-secret-123',
                requests: {
                    [RequestType.Chat]: {
                        model_id: 'gemini-4-hydrogen',
                        reasoning_level: 'high',
                        parameters: { temperature: 0.8, use_stream: true, thought_format: 'think' },
                    },
                },
            });

            await store.writeAuth({
                version: 1,
                activeAccountId: 'acc-1',
                accounts: [
                    {
                        id: 'acc-1',
                        googleId: 'g-1',
                        email: 'user@example.com',
                        name: 'Test User',
                        picture: '',
                        accessToken: 'at-123',
                        refreshToken: 'rt-123',
                        expiresAt: '2099-01-01T00:00:00.000Z',
                        projectId: 'proj-1',
                        serviceTier: 'Google AI Pro',
                        optOut: true,
                        creditOverage: false,
                    },
                ],
            });

            const configStat = await fs.stat(store.getConfigPath());
            const authStat = await fs.stat(store.getAuthPath());
            assert.equal(configStat.mode & 0o777, 0o600);
            assert.equal(authStat.mode & 0o777, 0o600);

            const loadedConfig = await store.readConfig();
            assert.equal(loadedConfig.apiKey, 'local-secret-123');
            assert.equal(loadedConfig.requests.chat?.model_id, 'gemini-4-hydrogen');

            const backup = await store.exportBackup();
            assert.equal(backup.version, '1.0');
            assert.equal(backup.data.api_key, 'local-secret-123');

            // Reset to empty and restore from backup
            const store2 = new FileStorage(path.join(tmpDir, 'restored'));
            const restored = await store2.importBackup(backup);
            assert.equal(restored.config.apiKey, 'local-secret-123');
            assert.equal(restored.config.requests.chat?.reasoning_level, 'high');
            assert.equal(restored.auth.accounts[0]?.email, 'user@example.com');
        } finally {
            await fs.rm(tmpDir, { recursive: true, force: true });
        }
    });
});
