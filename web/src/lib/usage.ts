import type { ModelCatalog, ModelInfo, QuotaBucket, QuotaGroup, ReasoningLevel } from './types';
import { REASONING_LEVELS } from './types';

export function quotaGroupLabel(group: QuotaGroup): string {
  const name = group.displayName || 'Usage';
  return name.replace(/^Antigravity\s+/i, '');
}

export function quotaWindowLabel(bucket: QuotaBucket): string {
  if (bucket.displayName) return bucket.displayName;
  if (bucket.window === '5h') return '5-hour';
  if (bucket.window === 'weekly') return 'Weekly';
  return bucket.window || 'Limit';
}

export function remainingLabel(fraction: number | null): string {
  if (fraction === null || !Number.isFinite(fraction)) return '—';
  return `${Math.round(fraction * 100)}%`;
}

export function limitingFraction(group: QuotaGroup): number | null {
  const values = group.buckets.map((b) => b.remainingFraction).filter((v): v is number => v !== null);
  return values.length ? Math.min(...values) : null;
}

export function resetLabel(resetTime: string, now: number): string {
  if (!resetTime) return '';
  const diff = Date.parse(resetTime) - now;
  if (!Number.isFinite(diff) || diff <= 0) return '';
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function updatedLabel(updatedAt: number | undefined, now: number): string {
  if (!updatedAt) return 'Not updated';
  const secs = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (secs < 10) return 'Just now';
  if (secs < 60) return `${secs}s ago`;
  return `${Math.floor(secs / 60)}m ago`;
}

export function formatExpiry(expiresInMs: number): string {
  if (!expiresInMs || expiresInMs <= 0) return 'Expired / Refresh needed';
  const mins = Math.floor(expiresInMs / 60_000);
  if (mins < 1) return '< 1m left';
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m left`;
}

export function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ${seconds % 60}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

export function mergeCatalogs(catalogs: (ModelCatalog | undefined)[]): ModelCatalog | undefined {
  const known = catalogs.filter((c): c is ModelCatalog => Boolean(c));
  return known.length ? { requestIds: [...new Set(known.flatMap((c) => c.requestIds))] } : undefined;
}

export function getModelReasoningLevels(model: ModelInfo | undefined, catalog?: ModelCatalog): ReasoningLevel[] {
  if (!model?.reasoningIds) return [];
  const levels = REASONING_LEVELS.filter((level) => Boolean(model.reasoningIds?.[level]));
  if (!catalog) return levels;
  const available = levels.filter((level) => catalog.requestIds.includes(model.reasoningIds![level]!));
  return available.length ? available : levels;
}

export function isModelInCatalog(model: ModelInfo, catalog?: ModelCatalog): boolean {
  if (!catalog) return true;
  if (model.reasoningIds) {
    return Object.values(model.reasoningIds).some((id) => id && catalog.requestIds.includes(id));
  }
  return Boolean(model.requestId && catalog.requestIds.includes(model.requestId));
}
