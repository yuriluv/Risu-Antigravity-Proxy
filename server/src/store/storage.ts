import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
    RequestType,
    REQUEST_TYPES,
    type Account,
    type AccountState,
    type ConfiguredRequestType,
    type ModelParameters,
    type RoutingSettings,
} from '../shared/types.js';
import { DEFAULT_MODEL_ID, normalizeModelSelection, type ModelSelection } from '../antigravity/models.js';

export interface ModelConfiguration extends ModelSelection {
    parameters: ModelParameters;
}

export interface ProxyConfig {
    version: 3;
    apiKey?: string;
    requests: Partial<Record<ConfiguredRequestType, ModelConfiguration>>;
    previousModelConfigs?: Record<string, unknown>;
}

export interface BackupData {
    version: string;
    timestamp: string;
    data: Record<string, string>;
}

const DEFAULT_ROUTING = (): RoutingSettings => ({ mode: 'manual', excludedAccountIds: [] });
const EMPTY_ACCOUNT_STATE = (): AccountState => ({ version: 1, activeAccountId: null, accounts: [] });
const ACCOUNT_STRING_FIELDS = [
    'id',
    'googleId',
    'email',
    'name',
    'picture',
    'accessToken',
    'refreshToken',
    'expiresAt',
    'projectId',
    'serviceTier',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeModelConfig(config: ModelConfiguration): ModelConfiguration {
    const parameters: ModelParameters & { thinking_level?: unknown; thinking_tokens?: unknown } = {
        ...config.parameters,
    };
    delete parameters.thinking_level;
    delete parameters.thinking_tokens;
    return { ...normalizeModelSelection(config.model_id, config.reasoning_level), parameters };
}

function readModelConfig(raw: unknown): ModelConfiguration | undefined {
    if (!isRecord(raw)) return;
    const config = raw as unknown as ModelConfiguration;
    if (
        typeof config.model_id !== 'string' ||
        ['__proto__', 'prototype', 'constructor'].includes(config.model_id) ||
        !isRecord(config.parameters)
    ) {
        return;
    }
    return normalizeModelConfig(config);
}

export function migrateProxyConfig(value: unknown): ProxyConfig {
    const settings: ProxyConfig = { version: 3, requests: {} };
    if (!isRecord(value)) return settings;
    if (typeof value.apiKey === 'string' && value.apiKey.trim()) {
        settings.apiKey = value.apiKey.trim();
    }
    const beta = value.version === 2 && isRecord(value.models);
    const configs =
        value.version === 3 && isRecord(value.requests)
            ? value.requests
            : beta
              ? isRecord(value.legacyRequestConfigs)
                  ? value.legacyRequestConfigs
                  : {}
              : value;
    for (const type of REQUEST_TYPES) {
        const config = readModelConfig(Object.prototype.hasOwnProperty.call(configs, type) ? configs[type] : undefined);
        if (config) settings.requests[type] = config;
    }
    if (beta) {
        settings.previousModelConfigs = value.models as Record<string, unknown>;
        if (!settings.requests.chat) {
            const chat = readModelConfig((value.models as Record<string, unknown>)[DEFAULT_MODEL_ID]);
            if (chat) settings.requests[RequestType.Chat] = chat;
        }
    } else if (isRecord(value.previousModelConfigs)) {
        settings.previousModelConfigs = value.previousModelConfigs;
    }
    return settings;
}

export function parseRoutingSettings(value: unknown, accountIds: Set<string>): RoutingSettings {
    const data = value as RoutingSettings;
    if (
        !data ||
        !['manual', 'fallback', 'round-robin'].includes(data.mode) ||
        !Array.isArray(data.excludedAccountIds) ||
        data.excludedAccountIds.some((id) => typeof id !== 'string')
    ) {
        throw new Error('Invalid account routing settings.');
    }
    return {
        mode: data.mode,
        excludedAccountIds: [...new Set(data.excludedAccountIds)].filter((id) => accountIds.has(id)),
    };
}

export function parseAccountState(raw: unknown): AccountState {
    if (raw === undefined || raw === '' || raw === 'undefined') return EMPTY_ACCOUNT_STATE();
    let state: any;
    try {
        state = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
        throw new Error('Invalid account settings.');
    }
    if (!state || state.version !== 1 || !Array.isArray(state.accounts)) {
        throw new Error('Invalid account settings.');
    }
    const ids = new Set<string>();
    const identities = new Set<string>();
    const accounts = state.accounts.map((item: any) => {
        if (
            !item ||
            ACCOUNT_STRING_FIELDS.some((key) => typeof item[key] !== 'string') ||
            !item.id ||
            typeof item.optOut !== 'boolean' ||
            typeof item.creditOverage !== 'boolean' ||
            (item.serviceTierId !== undefined && typeof item.serviceTierId !== 'string') ||
            ['__proto__', 'prototype', 'constructor'].includes(item.id) ||
            ids.has(item.id)
        ) {
            throw new Error('Invalid account settings.');
        }
        ids.add(item.id);
        const identity = item.googleId || item.email.toLowerCase();
        if (identity && identities.has(identity)) throw new Error('Duplicate account in settings.');
        if (identity) identities.add(identity);
        const account = Object.fromEntries(ACCOUNT_STRING_FIELDS.map((key) => [key, item[key]]));
        return {
            ...account,
            serviceTierId: item.serviceTierId || '',
            optOut: item.optOut,
            creditOverage: item.creditOverage,
        } as Account;
    });
    if (state.activeAccountId !== null && (typeof state.activeAccountId !== 'string' || !ids.has(state.activeAccountId))) {
        throw new Error('Invalid active account in settings.');
    }
    return {
        version: 1,
        activeAccountId: state.activeAccountId,
        accounts,
        ...(state.routing === undefined ? {} : { routing: parseRoutingSettings(state.routing, ids) }),
    };
}

export function accountsFromBackup(data: Record<string, string>): AccountState | undefined {
    if (Object.prototype.hasOwnProperty.call(data, 'accounts') && data.accounts && data.accounts !== 'undefined') {
        return parseAccountState(data.accounts);
    }
    if (
        !Object.prototype.hasOwnProperty.call(data, 'is_logged_in') &&
        !Object.prototype.hasOwnProperty.call(data, 'refresh_token') &&
        !Object.prototype.hasOwnProperty.call(data, 'access_token')
    ) {
        return undefined;
    }
    const value = (key: string) => (data[key] && data[key] !== 'undefined' ? data[key] : '');
    if (Number(data.is_logged_in) !== 1 || (!value('refresh_token') && !value('access_token'))) {
        return EMPTY_ACCOUNT_STATE();
    }
    const account: Account = {
        id: crypto.randomUUID(),
        googleId: '',
        email: '',
        name: 'Imported account',
        picture: '',
        accessToken: value('access_token'),
        refreshToken: value('refresh_token'),
        expiresAt: value('access_token_expires'),
        projectId: value('project_id'),
        serviceTier: value('service_tier'),
        optOut: Number(data.opt_out) === 1,
        creditOverage: Number(data.credit_overage) === 1,
    };
    return { version: 1, activeAccountId: account.id, accounts: [account] };
}

export class FileStorage {
    private dataDir: string;
    private configQueue: Promise<unknown> = Promise.resolve();
    private authQueue: Promise<unknown> = Promise.resolve();

    constructor(dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data')) {
        this.dataDir = dataDir;
    }

    setDataDir(dir: string): void {
        this.dataDir = dir;
    }

    getConfigPath(): string {
        return path.join(this.dataDir, 'config.json');
    }

    getAuthPath(): string {
        return path.join(this.dataDir, 'auth.json');
    }

    private async ensureDir(): Promise<void> {
        await fs.mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    }

    private async writeSecureJson(filePath: string, data: unknown): Promise<void> {
        await this.ensureDir();
        const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
        const content = JSON.stringify(data, null, 2);
        await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
        await fs.chmod(tmpPath, 0o600);
        await fs.rename(tmpPath, filePath);
        await fs.chmod(filePath, 0o600);
    }

    private async readJsonSafe<T>(filePath: string): Promise<T | undefined> {
        try {
            const raw = await fs.readFile(filePath, 'utf8');
            return JSON.parse(raw) as T;
        } catch (err: any) {
            if (err?.code === 'ENOENT') return undefined;
            throw err;
        }
    }

    async readConfig(): Promise<ProxyConfig> {
        await this.configQueue.catch(() => {});
        const raw = await this.readJsonSafe<unknown>(this.getConfigPath());
        return migrateProxyConfig(raw ?? {});
    }

    async writeConfig(config: ProxyConfig): Promise<ProxyConfig> {
        const normalized = migrateProxyConfig(config);
        const op = this.configQueue.catch(() => {}).then(async () => {
            await this.writeSecureJson(this.getConfigPath(), normalized);
            return normalized;
        });
        this.configQueue = op.catch(() => {});
        return op;
    }

    async updateConfig(updater: (current: ProxyConfig) => ProxyConfig): Promise<ProxyConfig> {
        const op = this.configQueue.catch(() => {}).then(async () => {
            const raw = await this.readJsonSafe<unknown>(this.getConfigPath());
            const current = migrateProxyConfig(raw ?? {});
            const next = migrateProxyConfig(updater(current));
            await this.writeSecureJson(this.getConfigPath(), next);
            return next;
        });
        this.configQueue = op.catch(() => {});
        return op;
    }

    async readAuth(): Promise<AccountState> {
        await this.authQueue.catch(() => {});
        const raw = await this.readJsonSafe<unknown>(this.getAuthPath());
        return raw ? parseAccountState(raw) : EMPTY_ACCOUNT_STATE();
    }

    async writeAuth(state: AccountState): Promise<AccountState> {
        const validated = parseAccountState(state);
        const op = this.authQueue.catch(() => {}).then(async () => {
            await this.writeSecureJson(this.getAuthPath(), validated);
            return validated;
        });
        this.authQueue = op.catch(() => {});
        return op;
    }

    async mutateAuth<T>(change: (state: AccountState) => T): Promise<T> {
        const op = this.authQueue.catch(() => {}).then(async () => {
            const raw = await this.readJsonSafe<unknown>(this.getAuthPath());
            const state = raw ? parseAccountState(raw) : EMPTY_ACCOUNT_STATE();
            const result = change(state);
            const validated = parseAccountState(state);
            await this.writeSecureJson(this.getAuthPath(), validated);
            return result;
        });
        this.authQueue = op.catch(() => {});
        return op;
    }

    async flush(): Promise<void> {
        await Promise.all([this.configQueue.catch(() => {}), this.authQueue.catch(() => {})]);
    }

    async exportBackup(): Promise<BackupData> {
        const [config, auth] = await Promise.all([this.readConfig(), this.readAuth()]);
        const { apiKey, ...modelSettings } = config;
        const data: Record<string, string> = {
            model_config: JSON.stringify(modelSettings),
            accounts: JSON.stringify(auth),
        };
        if (apiKey) {
            data.api_key = apiKey;
        }
        return {
            version: '1.0',
            timestamp: new Date().toISOString(),
            data,
        };
    }

    async importBackup(input: unknown): Promise<{ config: ProxyConfig; auth: AccountState }> {
        const backup = typeof input === 'string' ? (JSON.parse(input) as BackupData) : (input as BackupData);
        if (
            !backup ||
            backup.version !== '1.0' ||
            !isRecord(backup.data) ||
            Object.values(backup.data).some((v) => typeof v !== 'string')
        ) {
            throw new Error('Invalid or incompatible backup file.');
        }

        const accounts = accountsFromBackup(backup.data);
        let parsedModelConfig: unknown = {};
        if (typeof backup.data.model_config === 'string' && backup.data.model_config) {
            parsedModelConfig = JSON.parse(backup.data.model_config);
        }
        const nextConfig = migrateProxyConfig(parsedModelConfig);
        if (typeof backup.data.api_key === 'string' && backup.data.api_key.trim()) {
            nextConfig.apiKey = backup.data.api_key.trim();
        }

        const nextAuth = accounts ? await this.writeAuth(accounts) : await this.readAuth();
        const savedConfig = await this.writeConfig(nextConfig);
        return { config: savedConfig, auth: nextAuth };
    }
}

export const storage = new FileStorage();
export { DEFAULT_ROUTING };
