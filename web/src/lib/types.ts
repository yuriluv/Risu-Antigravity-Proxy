export type ConfiguredRequestType = 'chat' | 'memory' | 'emotion' | 'translate' | 'other';
export const REQUEST_TYPES: ConfiguredRequestType[] = ['chat', 'memory', 'emotion', 'translate', 'other'];

export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh';
export const REASONING_LEVELS: ReasoningLevel[] = ['low', 'medium', 'high', 'xhigh'];
export type ThoughtFormat = 'think' | 'reasoning_content';
export type RoutingMode = 'manual' | 'fallback' | 'round-robin';

export interface ModelParameters {
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  min_p?: number;
  top_k?: number;
  top_p?: number;
  temperature?: number;
  max_tokens?: number;
  media_resolution?: 'media_resolution_low' | 'media_resolution_medium' | 'media_resolution_high';
  stop_sequences?: string[];
  use_stream?: boolean;
  thought_format?: ThoughtFormat;
  active_tools?: ('google_search' | 'googleMaps' | 'url_context' | 'code_execution')[];
  seed?: number;
}

export interface ModelConfiguration {
  model_id: string;
  reasoning_level?: ReasoningLevel;
  parameters: ModelParameters;
}

export interface ProxyConfig {
  version: 3;
  apiKey?: string;
  requests: Partial<Record<ConfiguredRequestType, ModelConfiguration>>;
}

export interface ModelInfo {
  id: string;
  displayName: string;
  isLatest?: boolean;
  supportsPenalties?: boolean;
  defaultReasoningLevel?: ReasoningLevel;
  reasoningIds?: Partial<Record<ReasoningLevel, string>>;
  requestId?: string;
}

export interface ModelCatalog {
  requestIds: string[];
  exhaustedUntil?: Record<string, number>;
}

export interface QuotaBucket {
  window: string;
  displayName: string;
  remainingFraction: number | null;
  resetTime: string;
}

export interface QuotaGroup {
  displayName: string;
  description: string;
  buckets: QuotaBucket[];
}

export interface AccountSummary {
  id: string;
  googleId: string;
  email: string;
  name: string;
  picture: string;
  projectId: string;
  serviceTier: string;
  serviceTierId?: string;
  tierLabel: string;
  expiresAt?: string;
  expiresInMs: number;
  optOut: boolean;
  creditOverage: boolean;
}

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

export interface RoutingSettings {
  mode: RoutingMode;
  excludedAccountIds: string[];
}

export interface AccountHold {
  accountId: string;
  model?: string;
  until: number;
  reason: 'rate-limit' | 'server' | 'access' | 'auth';
}

export interface AdminStatus {
  loggedIn: boolean;
  activeAccountId: string | null;
  activeAccount: AccountSummary | null;
  accounts: AccountSummary[];
  routing: RoutingSettings;
  routingStatus: {
    lastUsed?: { accountId: string; model: string; mode: RoutingMode; at: number };
    holds: AccountHold[];
  };
  statuses: Record<string, AccountStatus>;
  monitorError?: string;
  server: {
    port: number;
    host: string;
    uptimeSeconds: number;
  };
}
