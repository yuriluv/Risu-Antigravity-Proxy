import { AccountManager } from './accounts.js';
import { accountMonitor } from './monitor.js';
import { AuthManager } from './auth.js';
import { DEFAULT_ROUTING } from '../store/storage.js';
import type { ModelCatalog } from './catalog.js';
import { abortable, checkAborted } from '../shared/abort.js';
import { AccountAuthError } from '../shared/errors.js';
import { AppEvent, eventEmitter } from '../shared/events.js';
import type { AccountSummary, RoutingMode } from '../shared/types.js';

export interface AccountHold {
    accountId: string;
    model?: string;
    until: number;
    reason: 'rate-limit' | 'server' | 'access' | 'auth';
}

export interface RoutingStatus {
    lastUsed?: { accountId: string; model: string; mode: RoutingMode; at: number };
    holds: AccountHold[];
}

export interface RoutedAttempt<T> {
    value: T;
    status: number;
    headers?: Record<string, string>;
    finished?: Promise<void>;
}

interface Dependencies {
    list: typeof AccountManager.list;
    catalogs: () => Promise<Record<string, ModelCatalog | undefined>>;
    refreshAuth: (accountId: string) => Promise<unknown>;
    now: () => number;
    deadlineMs: number;
}

const defaults: Dependencies = {
    list: () => AccountManager.list(),
    catalogs: async () => {
        const state = await accountMonitor.refresh();
        return Object.fromEntries(Object.entries(state.statuses).map(([id, status]) => [id, status.catalog]));
    },
    refreshAuth: (id) => AuthManager.getAccessToken(id, true),
    now: () => Date.now(),
    deadlineMs: 120_000,
};

export function retryDelay(headers: Record<string, string> | undefined, now: number, fallback: number): number {
    const value = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === 'retry-after')?.[1]?.trim();
    if (!value) return fallback;
    const seconds = Number(value);
    const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
    return Number.isFinite(milliseconds) ? Math.max(1000, milliseconds) : fallback;
}

export class AccountRouter {
    private status: RoutingStatus = { holds: [] };
    private cursors = new Map<string, string>();
    private fallbackAccounts = new Map<string, string>();
    private preferenceRevision = 0;
    private revision = 0;

    constructor(private deps: Dependencies = defaults) {}

    getStatus(): RoutingStatus {
        return {
            lastUsed: this.status.lastUsed ? { ...this.status.lastUsed } : undefined,
            holds: this.status.holds.filter((h) => h.until > this.deps.now()),
        };
    }

    reset(accountId?: string): void {
        this.revision++;
        this.cursors.clear();
        this.preferSelectedAccount();
        this.status = {
            holds: accountId ? this.status.holds.filter((hold) => hold.accountId !== accountId) : [],
            ...(accountId && this.status.lastUsed?.accountId !== accountId ? { lastUsed: this.status.lastUsed } : {}),
        };
    }

    preferSelectedAccount(): void {
        this.preferenceRevision++;
        this.fallbackAccounts.clear();
    }

    private hold(accountId: string, model: string | undefined, reason: AccountHold['reason'], until: number): void {
        this.status = {
            ...this.status,
            holds: [
                ...this.status.holds.filter((hold) => !(hold.accountId === accountId && hold.model === model)),
                { accountId, model, reason, until },
            ],
        };
    }

    private blocked(id: string, model: string): boolean {
        return this.status.holds.some(
            (hold) => hold.accountId === id && (!hold.model || hold.model === model) && hold.until > this.deps.now(),
        );
    }

    async execute<T>(
        model: string,
        attempt: (accountId: string, signal: AbortSignal) => Promise<RoutedAttempt<T>>,
        signal?: AbortSignal,
    ): Promise<T> {
        checkAborted(signal);
        const controller = new AbortController();
        const abort = () => controller.abort(signal?.reason || new DOMException('Cancelled', 'AbortError'));
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const cleanup = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', abort);
        };
        let handedOff = false;
        const revision = this.revision;
        const preferenceRevision = this.preferenceRevision;
        try {
            const state = await abortable(this.deps.list(), controller.signal);
            const savedRouting = state.routing || DEFAULT_ROUTING();
            const routing = { ...savedRouting, excludedAccountIds: [...savedRouting.excludedAccountIds] };
            const automatic = routing.mode !== 'manual';
            if (automatic) {
                timer = setTimeout(
                    () => controller.abort(new DOMException('Account routing timed out.', 'TimeoutError')),
                    this.deps.deadlineMs,
                );
            }
            let candidates: AccountSummary[] = automatic
                ? state.accounts.filter((account) => !routing.excludedAccountIds.includes(account.id))
                : state.accounts.filter((account) => account.id === state.activeAccountId);
            const ids = new Set(state.accounts.map((account) => account.id));
            for (const [requestModel, id] of this.fallbackAccounts) {
                if (!ids.has(id)) this.fallbackAccounts.delete(requestModel);
            }
            this.status = {
                holds: this.status.holds.filter((hold) => ids.has(hold.accountId) && hold.until > this.deps.now()),
                lastUsed:
                    this.status.lastUsed && ids.has(this.status.lastUsed.accountId)
                        ? this.status.lastUsed
                        : undefined,
            };
            if (automatic) {
                const catalogs = await abortable(this.deps.catalogs(), controller.signal);
                candidates = candidates.filter(
                    (account) =>
                        catalogs[account.id]?.requestIds.includes(model) &&
                        (catalogs[account.id]?.exhaustedUntil?.[model] || 0) <= this.deps.now() &&
                        !this.blocked(account.id, model),
                );
            }
            const preferred = this.fallbackAccounts.get(model) || state.activeAccountId || candidates[0]?.id;
            if (routing.mode === 'fallback') {
                candidates.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
            } else if (routing.mode === 'round-robin' && candidates.length) {
                const next = (candidates.findIndex((account) => account.id === this.cursors.get(model)) + 1) % candidates.length;
                candidates = [...candidates.slice(next), ...candidates.slice(0, next)];
                this.cursors.set(model, candidates[0].id);
            }
            const failures: string[] = [];
            let firstQuotaFailure: RoutedAttempt<T> | undefined;
            for (const account of candidates) {
                checkAborted(controller.signal);
                if (revision !== this.revision) throw new Error('Accounts changed. Please send the request again.');
                if (automatic && this.blocked(account.id, model)) continue;
                let refreshed = false;
                while (true) {
                    checkAborted(controller.signal);
                    if (revision !== this.revision) throw new Error('Accounts changed. Please send the request again.');
                    const live = await abortable(this.deps.list(), controller.signal);
                    const liveRouting = live.routing || DEFAULT_ROUTING();
                    if (automatic && liveRouting.mode !== routing.mode) {
                        throw new Error('Account usage settings changed. Please send the request again.');
                    }
                    if (
                        !live.accounts.some((item) => item.id === account.id) ||
                        (automatic && liveRouting.excludedAccountIds.includes(account.id))
                    ) {
                        break;
                    }
                    checkAborted(controller.signal);
                    let result: RoutedAttempt<T>;
                    try {
                        result = await abortable(attempt(account.id, controller.signal), controller.signal);
                    } catch (error) {
                        checkAborted(controller.signal);
                        if (!(error instanceof AccountAuthError) || !automatic) throw error;
                        this.hold(
                            account.id,
                            undefined,
                            error.needsLogin ? 'auth' : 'server',
                            error.needsLogin ? Infinity : this.deps.now() + 15_000,
                        );
                        failures.push(error.needsLogin ? 'sign-in needed' : 'authentication unavailable');
                        break;
                    }
                    if (result.status >= 200 && result.status < 300) {
                        checkAborted(controller.signal);
                        if (
                            routing.mode === 'fallback' &&
                            revision === this.revision &&
                            preferenceRevision === this.preferenceRevision
                        ) {
                            const current = this.fallbackAccounts.get(model);
                            if (!current || current === preferred || current === account.id || this.blocked(current, model)) {
                                this.fallbackAccounts.set(model, account.id);
                            }
                        }
                        if (revision === this.revision) {
                            this.status = {
                                ...this.status,
                                lastUsed: { accountId: account.id, model, mode: routing.mode, at: this.deps.now() },
                            };
                        }
                        clearTimeout(timer);
                        if (result.finished) {
                            handedOff = true;
                            void result.finished.then(cleanup, cleanup);
                        }
                        return result.value;
                    }
                    if (result.status === 401 && !refreshed) {
                        refreshed = true;
                        try {
                            await abortable(this.deps.refreshAuth(account.id), controller.signal);
                        } catch (error) {
                            checkAborted(controller.signal);
                            if (!automatic) throw error;
                            const needsLogin = error instanceof AccountAuthError && error.needsLogin;
                            this.hold(
                                account.id,
                                undefined,
                                needsLogin ? 'auth' : 'server',
                                needsLogin ? Infinity : this.deps.now() + 15_000,
                            );
                            failures.push(needsLogin ? 'sign-in needed' : 'authentication unavailable');
                            break;
                        }
                        continue;
                    }
                    if (!automatic) return result.value;
                    const status = result.status;
                    if (status === 429 && !firstQuotaFailure) firstQuotaFailure = result;
                    if (status === 401) this.hold(account.id, undefined, 'auth', Infinity);
                    else if (status === 429) {
                        this.hold(
                            account.id,
                            model,
                            'rate-limit',
                            this.deps.now() + retryDelay(result.headers, this.deps.now(), 60_000),
                        );
                    } else if (status === 403 || status === 404) {
                        this.hold(account.id, model, 'access', this.deps.now() + 5 * 60_000);
                    } else if (status >= 500 && status <= 599) {
                        this.hold(
                            account.id,
                            model,
                            'server',
                            this.deps.now() + retryDelay(result.headers, this.deps.now(), 15_000),
                        );
                    } else {
                        return result.value;
                    }
                    failures.push(`HTTP ${status}`);
                    break;
                }
            }
            if (firstQuotaFailure) return firstQuotaFailure.value;
            throw new Error(
                automatic
                    ? `No available account can run this model${failures.length ? ` (${[...new Set(failures)].join(', ')})` : ''}. Check enabled accounts, model access, usage limits and sign-in.`
                    : 'Select an account in Antigravity settings, or add an account.',
            );
        } finally {
            if (!handedOff) {
                cleanup();
                controller.abort();
            }
        }
    }
}

export const accountRouter = new AccountRouter();
eventEmitter.on(AppEvent.BACKUP_RESTORE, () => accountRouter.reset());
eventEmitter.on(AppEvent.ACCOUNT_SIGNED_IN, (id: string) => accountRouter.reset(id));
eventEmitter.on(AppEvent.ACCOUNT_SELECTED, () => accountRouter.preferSelectedAccount());
