export enum RequestType {
    Chat = 'chat',
    Memory = 'memory',
    Emotion = 'emotion',
    Translate = 'translate',
    Other = 'other',
    Unknown = 'unknown',
}

export const REQUEST_TYPES = [
    RequestType.Chat,
    RequestType.Memory,
    RequestType.Emotion,
    RequestType.Translate,
    RequestType.Other,
] as const;

export type ConfiguredRequestType = (typeof REQUEST_TYPES)[number];

export function getRequestTypeLabel(type: ConfiguredRequestType): string {
    return type.charAt(0).toUpperCase() + type.slice(1);
}

export interface PluginParameters {
    frequency_penalty?: number;
    presence_penalty?: number;
    repetition_penalty?: number;
    min_p?: number;
    top_k?: number;
    top_p?: number;
    temperature?: number;
    max_tokens?: number;
}

export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh';
export type ThoughtFormat = 'think' | 'reasoning_content';

export interface ModelParameters extends PluginParameters {
    media_resolution?: 'media_resolution_low' | 'media_resolution_medium' | 'media_resolution_high';
    stop_sequences?: string[];
    use_stream?: boolean;
    thought_format?: ThoughtFormat;
    active_tools?: ('google_search' | 'googleMaps' | 'url_context' | 'code_execution')[];
    seed?: number;
}

export type RoutingMode = 'manual' | 'fallback' | 'round-robin';

export interface RoutingSettings {
    mode: RoutingMode;
    excludedAccountIds: string[];
}

export interface Account {
    id: string;
    googleId: string;
    email: string;
    name: string;
    picture: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: string;
    projectId: string;
    serviceTier: string;
    serviceTierId?: string;
    optOut: boolean;
    creditOverage: boolean;
}

export type AccountSummary = Omit<Account, 'accessToken' | 'refreshToken' | 'expiresAt'> & {
    expiresAt?: string;
};

export interface AccountState {
    version: 1;
    activeAccountId: string | null;
    accounts: Account[];
    routing?: RoutingSettings;
}
