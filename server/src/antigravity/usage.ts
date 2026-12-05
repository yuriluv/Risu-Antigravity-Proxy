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

function windowOrder(window: string): number {
    return window === 'weekly' ? 0 : window === '5h' ? 1 : 2;
}

export function parseQuotaGroups(data: any): QuotaGroup[] {
    if (!data || !Array.isArray(data.groups)) throw new Error('Invalid quota response.');
    return data.groups.map((group: any) => ({
        displayName: typeof group.displayName === 'string' ? group.displayName : 'Usage',
        description: typeof group.description === 'string' ? group.description : '',
        buckets: (Array.isArray(group.buckets) ? group.buckets : [])
            .filter((bucket: any) => bucket.disabled !== true)
            .map((bucket: any) => ({
                window: String(bucket.window || ''),
                displayName: String(bucket.displayName || ''),
                remainingFraction:
                    typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)
                        ? Math.max(0, Math.min(1, bucket.remainingFraction))
                        : null,
                resetTime: typeof bucket.resetTime === 'string' ? bucket.resetTime : '',
            }))
            .sort((a: QuotaBucket, b: QuotaBucket) => windowOrder(a.window) - windowOrder(b.window)),
    }));
}
