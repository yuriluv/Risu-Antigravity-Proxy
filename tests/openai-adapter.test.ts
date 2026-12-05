import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildAntigravityBody,
    buildOpenAIModelsList,
    createOpenAISSEStream,
    formatNonStreamResponse,
    type OpenAIChatCompletionRequest,
} from '../server/src/adapter/openai.js';
import type { ProxyConfig } from '../server/src/store/storage.js';

const sampleConfig: ProxyConfig = {
    version: 3,
    requests: {
        chat: {
            model_id: 'gemini-4-hydrogen',
            reasoning_level: 'high',
            parameters: {
                temperature: 0.7,
                frequency_penalty: 0.5, // should be stripped for gemini-4-hydrogen
                use_stream: true,
                thought_format: 'think',
                active_tools: ['google_search'],
            },
        },
        translate: {
            model_id: 'claude-opus-5-5',
            reasoning_level: 'low',
            parameters: {
                temperature: 0.2,
                frequency_penalty: 0.3,
                thought_format: 'reasoning_content',
            },
        },
    },
};

describe('OpenAI Adapter', () => {
    it('maps antigravity-* profile models and direct model:level specs', () => {
        const reqChat: OpenAIChatCompletionRequest = {
            model: 'antigravity-chat',
            messages: [
                { role: 'system', content: 'Be helpful.' },
                { role: 'user', content: 'Hello' },
                { role: 'assistant', content: 'Hi!' },
            ],
        };
        const built = buildAntigravityBody(reqChat, sampleConfig);
        assert.equal(built.requestModel, 'gemini-4-hydrogen-high');
        assert.equal(built.stream, true);
        assert.equal(built.thoughtFormat, 'think');
        assert.equal(built.body.request.generationConfig.temperature, 0.7);
        assert.equal(built.body.request.generationConfig.frequencyPenalty, undefined);
        assert.deepEqual(built.body.request.tools, [{ google_search: {} }]);
        // system + user merged into single user turn, followed by model
        assert.equal(built.body.request.contents.length, 2);
        assert.equal(built.body.request.contents[0].role, 'user');
        assert.equal(built.body.request.contents[0].parts.length, 2);
        assert.equal(built.body.request.contents[1].role, 'model');

        const reqDirect: OpenAIChatCompletionRequest = {
            model: 'claude-opus-5-5:medium',
            stream: false,
            frequency_penalty: 0.4,
            messages: [{ role: 'user', content: 'Test' }],
        };
        const direct = buildAntigravityBody(reqDirect, sampleConfig);
        assert.equal(direct.requestModel, 'claude-opus-5-5-medium');
        assert.equal(direct.stream, false);
        assert.equal(direct.body.request.generationConfig.frequencyPenalty, 0.4);
    });

    it('formats non-stream responses with <think> tags or reasoning_content', () => {
        const raw = {
            response: {
                candidates: [
                    {
                        content: {
                            parts: [
                                { text: 'Thinking step 1.', thought: true },
                                { text: 'Final answer.', thought: false },
                            ],
                        },
                    },
                ],
                usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 20, totalTokenCount: 30 },
            },
        };

        const withThink = formatNonStreamResponse(raw, 'antigravity-chat', 'think');
        assert.equal(withThink.choices[0].message.content, '<think>\nThinking step 1.\n</think>\n\nFinal answer.');
        assert.equal(withThink.usage?.total_tokens, 30);

        const withReasoningField = formatNonStreamResponse(raw, 'antigravity-translate', 'reasoning_content');
        assert.equal(withReasoningField.choices[0].message.content, 'Final answer.');
        assert.equal(withReasoningField.choices[0].message.reasoning_content, 'Thinking step 1.');
    });

    it('converts Antigravity SSE stream to OpenAI SSE with <think> tags', async () => {
        const ssePayload = [
            'data: {"response":{"candidates":[{"content":{"parts":[{"text":"Plan: ","thought":true}]}}]}}\n\n',
            'data: {"response":{"candidates":[{"content":{"parts":[{"text":"done.","thought":true}]}}]}}\n\n',
            'data: {"response":{"candidates":[{"content":{"parts":[{"text":"Hello world!"}]}}]}}\n\n',
            'data: [DONE]\n\n',
        ].join('');

        const upstream = new Response(ssePayload, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
        });

        const { stream, finished } = await createOpenAISSEStream(upstream, 'antigravity-chat', 'think');
        const text = await new Response(stream).text();
        await finished;

        const lines = text
            .split('\n')
            .filter((l) => l.startsWith('data: '))
            .map((l) => l.slice(6));

        assert.equal(lines[lines.length - 1], '[DONE]');
        const chunks = lines.slice(0, -1).map((l) => JSON.parse(l));
        const combinedContent = chunks.map((c) => c.choices[0]?.delta?.content || '').join('');
        assert.equal(combinedContent, '<think>\nPlan: done.\n</think>\n\nHello world!');
        assert.equal(chunks[0].choices[0].delta.role, 'assistant');
        assert.equal(chunks[chunks.length - 1].choices[0].finish_reason, 'stop');
    });

    it('lists 5 profile models and model:level combinations', () => {
        const list = buildOpenAIModelsList();
        const ids = list.data.map((m) => m.id);
        for (const profile of [
            'antigravity-chat',
            'antigravity-memory',
            'antigravity-emotion',
            'antigravity-translate',
            'antigravity-other',
        ]) {
            assert.ok(ids.includes(profile), `Missing profile ${profile}`);
        }
        assert.ok(ids.includes('gemini-4-hydrogen'));
        assert.ok(ids.includes('gemini-4-hydrogen:xhigh'));
    });
});
