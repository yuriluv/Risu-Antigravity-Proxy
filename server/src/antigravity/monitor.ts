import { AccountManager } from './accounts.js';
import { AuthManager } from './auth.js';
import { AntigravityManager } from './api.js';
import { parseModelCatalog, type ModelCatalog } from './catalog.js';
import { parseQuotaGroups, type QuotaGroup } from './usage.js';
import { AppEvent, eventEmitter } from '../shared/events.js';
import { DEFAULT_ROUTING } from '../store/storage.js';
import { AccountAuthError } from '../shared/errors.js';
import type { AccountSummary, RoutingSettings } from '../shared/types.js';

export const USAGE_REFRESH_MS = 60_000;
export const CATALOG_REFRESH_MS = 5 * 60_000;

export interface AccountStatus {
    quota?: QuotaGroup[];
    quotaUpdatedAt?: number;
    quotaError?: string;
    catalog?: ModelCatalog;
    catalogUpdatedAt?: number;
    catalogError?: string;
    loading: boolean;
    authRequired?: boolean;
}

export interface MonitorState {
    accounts: AccountSummary[];
    activeAccountId: string | null;
    statuses: Record<string, AccountStatus>;
    routing: RoutingSettings;
    error?: string;
}

interface MonitorDependencies {
    list: typeof AccountManager.list;
    profile: typeof AuthManager.fetchUserProfile;
    quota: typeof AntigravityManager.fetchUserQuotaSummary;
    catalog: typeof AntigravityManager.fetchAvailableModels;
    tier: typeof AntigravityManager.loadAccountData;
    now: () => number;
}

const defaults: MonitorDependencies = {
    list: () => AccountManager.list(),
    profile: (id) => AuthManager.fetchUserProfile(id),
    quota: (id) => AntigravityManager.fetchUserQuotaSummary(id),
    catalog: (id) => AntigravityManager.fetchAvailableModels(id),
    tier: (id) => AntigravityManager.loadAccountData(id),
    now: () => Date.now(),
};

export class AccountMonitor {
    private state: MonitorState = {
        accounts: [],
        activeAccountId: null,
        statuses: {},
        routing: DEFAULT_ROUTING(),
    };
    private pending = new Map<string, Promise<void>>();
    private profiled = new Set<string>();
    private lastAttempt = new Map<string, number>();
    private epochs = new Map<string, object>();
    private revision = 0;
    private listRequest = 0;

    constructor(private deps: MonitorDependencies = defaults) {
        eventEmitter.on(AppEvent.ACCOUNTS_CHANGED, () => {
            void this.refresh();
        });
        eventEmitter.on(AppEvent.BACKUP_RESTORE, () => {
            this.reset();
            void this.refresh(true);
        });
    }

    getState(): MonitorState {
        return { ...this.state, statuses: { ...this.state.statuses } };
    }

    reset(): void {
        this.revision++;
        this.epochs.clear();
        this.pending.clear();
        this.profiled.clear();
        this.lastAttempt.clear();
        this.state.statuses = {};
    }

    async refresh(force = false): Promise<MonitorState> {
        const revision = this.revision;
        const request = ++this.listRequest;
        try {
            const listed = await this.deps.list();
            if (revision !== this.revision || request !== this.listRequest) return this.getState();
            this.state.accounts = listed.accounts;
            this.state.activeAccountId = listed.activeAccountId;
            this.state.error = undefined;
            this.state.routing = listed.routing || DEFAULT_ROUTING();
            const ids = new Set(listed.accounts.map((a) => a.id));
            for (const id of Object.keys(this.state.statuses)) {
                if (!ids.has(id)) {
                    this.epochs.delete(id);
                    this.pending.delete(id);
                    this.profiled.delete(id);
                    this.lastAttempt.delete(id);
                    delete this.state.statuses[id];
                }
            }
            for (const account of listed.accounts) {
                if (!this.epochs.has(account.id)) this.epochs.set(account.id, {});
            }
            await Promise.all(listed.accounts.map((account) => this.refreshAccount(account, force)));
        } catch {
            if (revision === this.revision) {
                this.state.error = 'Could not load accounts.';
            }
        }
        return this.getState();
    }

    private refreshAccount(account: AccountSummary, force: boolean): Promise<void> {
        const id = account.id;
        const existing = this.pending.get(id);
        if (existing) return existing;
        const now = this.deps.now();
        const previous = this.state.statuses[id];
        if (!force && this.lastAttempt.has(id) && now - this.lastAttempt.get(id)! < USAGE_REFRESH_MS) {
            return Promise.resolve();
        }
        this.lastAttempt.set(id, now);
        const epoch = this.epochs.get(id);
        const valid = () => epoch === this.epochs.get(id);
        this.state.statuses[id] = { ...previous, loading: true };
        const update = (patch: Partial<AccountStatus>) => {
            if (valid()) {
                this.state.statuses[id] = { ...this.state.statuses[id], ...patch };
            }
        };
        const quota = this.deps
            .quota(id)
            .then((data) =>
                update({
                    quota: parseQuotaGroups(data),
                    quotaUpdatedAt: this.deps.now(),
                    quotaError: undefined,
                    authRequired: false,
                }),
            )
            .catch((error) =>
                update({
                    quotaError: 'Usage could not be refreshed.',
                    ...(error instanceof AccountAuthError && error.needsLogin ? { authRequired: true } : {}),
                }),
            );
        const catalogDue = force || !previous?.catalogUpdatedAt || now - previous.catalogUpdatedAt >= CATALOG_REFRESH_MS;
        const catalog = catalogDue
            ? this.deps
                  .catalog(id)
                  .then((data) =>
                      update({
                          catalog: parseModelCatalog(data),
                          catalogUpdatedAt: this.deps.now(),
                          catalogError: undefined,
                          authRequired: false,
                      }),
                  )
                  .catch((error) =>
                      update({
                          catalogError: 'Models could not be refreshed.',
                          ...(error instanceof AccountAuthError && error.needsLogin ? { authRequired: true } : {}),
                      }),
                  )
            : Promise.resolve();
        const tier = catalogDue ? this.deps.tier(id).catch(() => {}) : Promise.resolve();
        const profile = this.profiled.has(id)
            ? Promise.resolve()
            : this.deps
                  .profile(id)
                  .then(() => {
                      if (valid()) this.profiled.add(id);
                  })
                  .catch(() => {});
        const operation = Promise.all([quota, catalog, tier, profile])
            .then(async () => {
                if (!valid()) return;
                const request = ++this.listRequest;
                const listed = await this.deps.list();
                if (valid() && request === this.listRequest) {
                    this.state.accounts = listed.accounts;
                    this.state.activeAccountId = listed.activeAccountId;
                    this.state.routing = listed.routing || DEFAULT_ROUTING();
                }
                update({ loading: false });
            })
            .catch(() => update({ loading: false }));
        this.pending.set(id, operation);
        void operation.finally(() => {
            if (this.pending.get(id) === operation) this.pending.delete(id);
        });
        return operation;
    }
}

export const accountMonitor = new AccountMonitor();
