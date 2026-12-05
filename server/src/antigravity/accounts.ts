import { storage, DEFAULT_ROUTING } from '../store/storage.js';
import { AppEvent, eventEmitter } from '../shared/events.js';
import type { Account, AccountState, AccountSummary, RoutingMode, RoutingSettings } from '../shared/types.js';

export class AccountManager {
    static async read(): Promise<AccountState> {
        return storage.readAuth();
    }

    static async require(accountId?: string): Promise<Account> {
        const state = await this.read();
        const account = state.accounts.find((item) => item.id === (accountId ?? state.activeAccountId));
        if (!account) {
            throw new Error('Select an account in Antigravity settings, or add an account.');
        }
        return account;
    }

    static async list(): Promise<{
        accounts: AccountSummary[];
        activeAccountId: string | null;
        routing: RoutingSettings;
    }> {
        const state = await this.read();
        return {
            activeAccountId: state.activeAccountId,
            routing: state.routing || DEFAULT_ROUTING(),
            accounts: state.accounts.map(({ accessToken: _a, refreshToken: _r, ...summary }) => summary),
        };
    }

    static async replace(state: AccountState): Promise<void> {
        await storage.writeAuth(state);
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
    }

    static async add(account: Account): Promise<string> {
        const id = await storage.mutateAuth((state) => {
            const existing = state.accounts.find(
                (item) =>
                    (account.googleId && item.googleId === account.googleId) ||
                    ((!account.googleId || !item.googleId) &&
                        account.email &&
                        item.email.toLowerCase() === account.email.toLowerCase()),
            );
            if (existing) {
                Object.assign(existing, account, {
                    id: existing.id,
                    refreshToken: account.refreshToken || existing.refreshToken,
                    projectId: existing.projectId,
                    serviceTier: existing.serviceTier,
                    serviceTierId: existing.serviceTierId,
                    optOut: existing.optOut,
                    creditOverage: existing.creditOverage,
                });
            } else {
                state.accounts.push({ ...account });
            }
            state.activeAccountId = existing?.id ?? account.id;
            return state.activeAccountId;
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
        eventEmitter.emit(AppEvent.ACCOUNT_SIGNED_IN, id);
        return id;
    }

    static async update(
        accountId: string,
        patch: Partial<Omit<Account, 'id'>>,
        expected?: Pick<Account, 'accessToken' | 'refreshToken'>,
    ): Promise<void> {
        await storage.mutateAuth((state) => {
            const account = state.accounts.find((item) => item.id === accountId);
            if (
                !account ||
                (expected && (account.refreshToken !== expected.refreshToken || account.accessToken !== expected.accessToken))
            ) {
                throw new Error('Account changed while the operation was running. Please try again.');
            }
            Object.assign(account, patch);
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
    }

    static async activate(accountId: string): Promise<void> {
        await storage.mutateAuth((state) => {
            if (!state.accounts.some((item) => item.id === accountId)) {
                throw new Error('Account no longer exists.');
            }
            state.activeAccountId = accountId;
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
        eventEmitter.emit(AppEvent.ACCOUNT_SELECTED, accountId);
    }

    static async setRoutingMode(mode: RoutingMode): Promise<void> {
        await storage.mutateAuth((state) => {
            state.routing = { ...(state.routing || DEFAULT_ROUTING()), mode };
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
    }

    static async setRoutingIncluded(accountId: string, included: boolean): Promise<void> {
        await storage.mutateAuth((state) => {
            if (!state.accounts.some((account) => account.id === accountId)) {
                throw new Error('Account no longer exists.');
            }
            const routing = state.routing || DEFAULT_ROUTING();
            const excluded = new Set(routing.excludedAccountIds);
            if (included) excluded.delete(accountId);
            else excluded.add(accountId);
            state.routing = { ...routing, excludedAccountIds: [...excluded] };
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
    }

    static async remove(accountId: string): Promise<void> {
        await storage.mutateAuth((state) => {
            state.accounts = state.accounts.filter((item) => item.id !== accountId);
            if (state.activeAccountId === accountId) {
                state.activeAccountId = null;
            }
        });
        eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
    }
}
