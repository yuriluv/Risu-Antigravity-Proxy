import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    getRequestModelId,
    normalizeModelSelection,
    parseDirectModelSpec,
    supportsPenaltyParameters,
    getReasoningLevels,
} from '../server/src/antigravity/models.js';
import { getGenerationUserAgent } from '../server/src/antigravity/client.js';
import { parseModelCatalog, availableReasoningLevels } from '../server/src/antigravity/catalog.js';

describe('Antigravity models & catalog', () => {
    it('parses direct model specs with optional reasoning suffix', () => {
        assert.deepEqual(parseDirectModelSpec('gemini-4-hydrogen:xhigh'), {
            modelId: 'gemini-4-hydrogen',
            reasoningLevel: 'xhigh',
        });
        assert.deepEqual(parseDirectModelSpec('claude-opus-5-5:low'), {
            modelId: 'claude-opus-5-5',
            reasoningLevel: 'low',
        });
        assert.deepEqual(parseDirectModelSpec('gemini-3.8-flash'), {
            modelId: 'gemini-3.8-flash',
        });
        assert.deepEqual(parseDirectModelSpec('gemini-3-flash:unknown'), {
            modelId: 'gemini-3-flash:unknown',
        });
    });

    it('resolves request model IDs and reasoning levels', () => {
        assert.equal(getRequestModelId('gemini-4-hydrogen', 'xhigh'), 'gemini-4-hydrogen-xhigh');
        assert.equal(getRequestModelId('gemini-3.5-flash', 'high'), 'gemini-3-flash-agent');
        assert.equal(getRequestModelId('claude-opus-4-6'), 'claude-opus-4-6-thinking');
        assert.deepEqual(normalizeModelSelection('gemini-4-hydrogen-medium'), {
            model_id: 'gemini-4-hydrogen',
            reasoning_level: 'medium',
        });
    });

    it('enforces penalty parameter support and user agents', () => {
        assert.equal(supportsPenaltyParameters('gemini-4-hydrogen'), false);
        assert.equal(supportsPenaltyParameters('gemini-3.8-flash'), false);
        assert.equal(supportsPenaltyParameters('claude-opus-5-5'), true);

        assert.match(getGenerationUserAgent('gemini-4-neon-high'), /cli\/1\.5\.12/);
        assert.match(getGenerationUserAgent('gemini-4-hydrogen-low'), /cli\/1\.5\.8/);
        assert.match(getGenerationUserAgent('gemini-3.8-flash-high'), /ide\/2\.5\.5/);
    });

    it('parses model catalog and filters disabled/exhausted entries', () => {
        const catalog = parseModelCatalog({
            models: {
                'gemini-4-hydrogen-low': { enabled: true },
                'gemini-4-hydrogen-high': {
                    quotaInfo: { remainingFraction: 0, resetTime: '2099-01-01T00:00:00Z' },
                },
                'legacy-disabled': { disabled: true },
            },
        });
        assert.ok(catalog.requestIds.includes('gemini-4-hydrogen-low'));
        assert.ok(!catalog.requestIds.includes('legacy-disabled'));
        assert.ok(catalog.exhaustedUntil?.['gemini-4-hydrogen-high']);
        assert.deepEqual(availableReasoningLevels(catalog, 'gemini-4-hydrogen'), ['low', 'high']);
        assert.ok(getReasoningLevels('gemini-4-neon').includes('xhigh'));
    });
});
