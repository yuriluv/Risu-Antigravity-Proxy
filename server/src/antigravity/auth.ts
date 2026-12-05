import crypto from 'node:crypto';
import { AccountManager } from './accounts.js';
import { AccountAuthError } from '../shared/errors.js';
import type { Account } from '../shared/types.js';

const CLIENT_ID = '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
const CLIENT_SECRET = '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';
const SCOPES = [
    'https://www.googleapis.com/auth/cloud-platform',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/cclog',
    'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ');

interface PendingOAuth {
    verifier: string;
    redirectUri: string;
    createdAt: number;
}

function base64UrlEncode(buf: Buffer | Uint8Array): string {
    return Buffer.from(buf).toString('base64url');
}

function generateCodeVerifier(): string {
    return base64UrlEncode(crypto.randomBytes(32));
}

function generateCodeChallenge(verifier: string): string {
    return base64UrlEncode(crypto.createHash('sha256').update(verifier).digest());
}

function generateState(): string {
    return base64UrlEncode(crypto.randomBytes(16));
}

export class AuthManager {
    private static refreshes = new Map<string, Promise<string>>();
    private static pendingOAuth = new Map<string, PendingOAuth>();

    static async isLoggedIn(): Promise<boolean> {
        const state = await AccountManager.read();
        return state.accounts.some((account) => account.id === state.activeAccountId);
    }

    static async getAccessToken(accountId?: string, forceRefresh = false): Promise<string> {
        const account = await AccountManager.require(accountId);
        if (!forceRefresh && account.accessToken && Date.now() + 60_000 < Date.parse(account.expiresAt)) {
            return account.accessToken;
        }
        const pending = this.refreshes.get(account.id);
        if (pending) return pending;
        const refresh = this.refreshAccount(account);
        this.refreshes.set(account.id, refresh);
        try {
            return await refresh;
        } finally {
            if (this.refreshes.get(account.id) === refresh) this.refreshes.delete(account.id);
        }
    }

    private static async tokenRequest(params: URLSearchParams): Promise<any> {
        params.set('client_id', CLIENT_ID);
        params.set('client_secret', CLIENT_SECRET);
        const response = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            signal: AbortSignal.timeout(30_000),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
        });
        if (!response.ok) {
            let code = '';
            try {
                code = ((await response.json()) as any).error;
            } catch {
                /* Status still identifies an authentication failure. */
            }
            throw new AccountAuthError(response.status === 401 || code === 'invalid_grant', response.status);
        }
        const tokens = (await response.json()) as any;
        if (
            typeof tokens.access_token !== 'string' ||
            !tokens.access_token ||
            !Number.isFinite(Number(tokens.expires_in)) ||
            Number(tokens.expires_in) <= 0
        ) {
            throw new Error('Invalid Google authentication response.');
        }
        return tokens;
    }

    private static async refreshAccount(account: Account): Promise<string> {
        if (!account.refreshToken) throw new AccountAuthError(true);
        const tokens = await this.tokenRequest(
            new URLSearchParams({ refresh_token: account.refreshToken, grant_type: 'refresh_token' }),
        );
        await AccountManager.update(
            account.id,
            {
                accessToken: tokens.access_token,
                refreshToken: tokens.refresh_token || account.refreshToken,
                expiresAt: new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString(),
            },
            account,
        );
        return tokens.access_token;
    }

    private static prunePending(): void {
        const cutoff = Date.now() - 10 * 60_000;
        for (const [key, entry] of this.pendingOAuth.entries()) {
            if (entry.createdAt < cutoff) this.pendingOAuth.delete(key);
        }
    }

    static startOAuthLogin(redirectUri: string): { authUrl: string; state: string; redirectUri: string } {
        this.prunePending();
        const verifier = generateCodeVerifier();
        const challenge = generateCodeChallenge(verifier);
        const state = generateState();
        this.pendingOAuth.set(state, { verifier, redirectUri, createdAt: Date.now() });

        const query = new URLSearchParams({
            client_id: CLIENT_ID,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope: SCOPES,
            access_type: 'offline',
            prompt: 'consent select_account',
            code_challenge: challenge,
            code_challenge_method: 'S256',
            state,
        });
        return {
            authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`,
            state,
            redirectUri,
        };
    }

    static async completeOAuthCallback(input: {
        code?: string | null;
        state?: string | null;
        error?: string | null;
    }): Promise<string> {
        this.prunePending();
        if (input.error) {
            throw new Error(`Google OAuth error: ${input.error}`);
        }
        const state = input.state?.trim() || '';
        const code = input.code?.trim() || '';
        if (!state || !code || code.length < 10) {
            throw new Error('Invalid login callback parameters.');
        }
        const pending = this.pendingOAuth.get(state);
        if (!pending) {
            throw new Error('OAuth session expired or invalid state. Please start login again.');
        }
        this.pendingOAuth.delete(state);

        const tokens = await this.tokenRequest(
            new URLSearchParams({
                code,
                redirect_uri: pending.redirectUri,
                grant_type: 'authorization_code',
                code_verifier: pending.verifier,
            }),
        );
        const profile = await this.loadProfile(tokens.access_token);
        if (!profile.id || !profile.email) {
            throw new Error('Google did not return an account identity. Please sign in again.');
        }
        return AccountManager.add({
            id: crypto.randomUUID(),
            googleId: profile.id,
            email: profile.email,
            name: profile.name || profile.email,
            picture: profile.picture || '',
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token || '',
            expiresAt: new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString(),
            projectId: '',
            serviceTier: '',
            optOut: false,
            creditOverage: false,
        });
    }

    static async completeOAuthFromUrl(pastedUrl: string): Promise<string> {
        let callback: URL;
        try {
            callback = new URL(pastedUrl.trim());
        } catch {
            throw new Error('Invalid login callback URL.');
        }
        return this.completeOAuthCallback({
            code: callback.searchParams.get('code'),
            state: callback.searchParams.get('state'),
            error: callback.searchParams.get('error'),
        });
    }

    static async loginWithRefreshToken(refreshToken: string): Promise<string> {
        const trimmed = refreshToken.trim();
        if (!trimmed) throw new Error('Refresh token is required.');
        const tokens = await this.tokenRequest(
            new URLSearchParams({ refresh_token: trimmed, grant_type: 'refresh_token' }),
        );
        const profile = await this.loadProfile(tokens.access_token);
        if (!profile.id || !profile.email) {
            throw new Error('Google did not return an account identity.');
        }
        return AccountManager.add({
            id: crypto.randomUUID(),
            googleId: profile.id,
            email: profile.email,
            name: profile.name || profile.email,
            picture: profile.picture || '',
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token || trimmed,
            expiresAt: new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString(),
            projectId: '',
            serviceTier: '',
            optOut: false,
            creditOverage: false,
        });
    }

    static async logout(accountId?: string): Promise<void> {
        const account = await AccountManager.require(accountId);
        await AccountManager.remove(account.id);
    }

    private static async loadProfile(token: string): Promise<any> {
        const response = await fetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
            signal: AbortSignal.timeout(30_000),
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error(`Failed to load Google profile (HTTP ${response.status}).`);
        return response.json();
    }

    static async fetchUserProfile(accountId?: string): Promise<{ name: string; email: string; picture: string }> {
        const account = await AccountManager.require(accountId);
        const token = await this.getAccessToken(account.id);
        const profile = await this.loadProfile(token);
        if (
            (account.googleId && profile.id !== account.googleId) ||
            (account.email && profile.email?.toLowerCase() !== account.email.toLowerCase())
        ) {
            throw new Error('Google account identity did not match the saved account.');
        }
        await AccountManager.update(account.id, {
            googleId: profile.id || account.googleId,
            email: profile.email || account.email,
            name: profile.name || profile.email || account.name,
            picture: profile.picture || '',
        });
        return {
            name: profile.name || profile.email || account.name,
            email: profile.email || account.email,
            picture: profile.picture || '',
        };
    }
}
