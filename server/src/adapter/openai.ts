import crypto from 'node:crypto';
import {
    MODELS,
    DEFAULT_MODEL_ID,
    getReasoningLevels,
    getRequestModelId,
    parseDirectModelSpec,
    supportsPenaltyParameters,
} from '../antigravity/models.js';
import {
    REQUEST_TYPES,
    type ConfiguredRequestType,
    type ModelParameters,
    type PluginParameters,
    type ReasoningLevel,
    type ThoughtFormat,
} from '../shared/types.js';
import type { ProxyConfig } from '../store/storage.js';
import { abortable, checkAborted } from '../shared/abort.js';

export interface OpenAIMessageContentPart {
    type: string;
    text?: string;
    image_url?: { url: string };
}

export interface OpenAIMessage {
    role: string;
    content: string | OpenAIMessageContentPart[] | null;
    name?: string;
}

export interface OpenAIChatCompletionRequest {
    model: string;
    messages: OpenAIMessage[];
    stream?: boolean;
    temperature?: number;
    top_p?: number;
    top_k?: number;
    max_tokens?: number;
    max_completion_tokens?: number;
    frequency_penalty?: number;
    presence_penalty?: number;
    seed?: number;
    stop?: string | string[];
}

export interface GeminiPart {
    text?: string;
    thought?: boolean;
    inlineData?: {
        mimeType: string;
        data: string;
    };
}

export interface GeminiChat {
    role: 'user' | 'model' | 'function';
    parts: GeminiPart[];
}

export interface GeminiResponse {
    candidates?: Array<{
        content?: { parts?: GeminiPart[] };
        finishReason?: string;
    }>;
    usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
    };
}

export class StreamAPIError extends Error {
    constructor(public status: number) {
        super(`Model stream failed (HTTP ${status}).`);
    }
}

export const PROFILE_MODEL_IDS = REQUEST_TYPES.map((t) => `antigravity-${t}` as const);

export function resolveProfileType(model: string): ConfiguredRequestType | undefined {
    for (const type of REQUEST_TYPES) {
        if (model === `antigravity-${type}`) return type;
    }
    return undefined;
}

export function resolveModelAndParams(
    req: OpenAIChatCompletionRequest,
    config: ProxyConfig,
): {
    requestModel: string;
    requestedModel: string;
    params: ModelParameters;
    stream: boolean;
    thoughtFormat: ThoughtFormat;
    profileType?: ConfiguredRequestType;
} {
    const profileType = resolveProfileType(req.model);
    let baseModelId = DEFAULT_MODEL_ID;
    let reasoningLevel: ReasoningLevel | undefined;
    let savedParams: ModelParameters = {};

    if (profileType) {
        const tabConfig = config.requests[profileType];
        if (tabConfig) {
            baseModelId = tabConfig.model_id;
            reasoningLevel = tabConfig.reasoning_level;
            savedParams = { ...tabConfig.parameters };
        }
    } else {
        const spec = parseDirectModelSpec(req.model);
        baseModelId = spec.modelId;
        reasoningLevel = spec.reasoningLevel;
    }

    const requestModel = getRequestModelId(baseModelId, reasoningLevel);
    const requestParams: PluginParameters = {
        temperature: req.temperature,
        top_p: req.top_p,
        top_k: req.top_k,
        max_tokens: req.max_tokens ?? req.max_completion_tokens,
        frequency_penalty: req.frequency_penalty,
        presence_penalty: req.presence_penalty,
    };

    const merged: ModelParameters = { ...savedParams };
    for (const [key, value] of Object.entries(requestParams)) {
        if (value !== undefined && !(key in merged)) {
            (merged as any)[key] = value;
        }
    }
    if (req.seed !== undefined && merged.seed === undefined) {
        merged.seed = req.seed;
    }
    if (req.stop !== undefined && merged.stop_sequences === undefined) {
        merged.stop_sequences = Array.isArray(req.stop) ? req.stop : [req.stop];
    }

    const stream = req.stream !== undefined ? req.stream === true : merged.use_stream === true;
    const thoughtFormat: ThoughtFormat = merged.thought_format === 'reasoning_content' ? 'reasoning_content' : 'think';

    return {
        requestModel,
        requestedModel: req.model,
        params: merged,
        stream,
        thoughtFormat,
        profileType,
    };
}

function parseGeminiRole(role: string): 'user' | 'model' | 'function' {
    switch (role) {
        case 'assistant':
            return 'model';
        case 'function':
        case 'tool':
            return 'function';
        default:
            return 'user';
    }
}

function messageToParts(msg: OpenAIMessage): GeminiPart[] {
    const parts: GeminiPart[] = [];
    if (typeof msg.content === 'string') {
        if (msg.content.length > 0) parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
        for (const item of msg.content) {
            if (!item || typeof item !== 'object') continue;
            if (item.type === 'text' && typeof item.text === 'string') {
                parts.push({ text: item.text });
            } else if (item.type === 'image_url' && item.image_url?.url) {
                const url = item.image_url.url;
                const match = /^data:([^;]+);base64,(.+)$/i.exec(url);
                if (match) {
                    parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
                }
            }
        }
    }
    if (parts.length === 0) {
        parts.push({ text: '' });
    }
    return parts;
}

export function parseGeminiChat(messages: OpenAIMessage[]): GeminiChat[] {
    const chats: GeminiChat[] = [];
    for (const msg of messages) {
        const role = parseGeminiRole(msg.role);
        const msgParts = messageToParts(msg);
        const lastChat = chats.length > 0 ? chats[chats.length - 1] : null;
        if (lastChat && lastChat.role === role) {
            lastChat.parts.push(...msgParts);
        } else {
            chats.push({ role, parts: msgParts });
        }
    }
    return chats;
}

export function getGenerationConfig(params: ModelParameters, modelId?: string): Record<string, any> {
    const generationConfig: Record<string, any> = {};

    if (!modelId || supportsPenaltyParameters(modelId)) {
        if (params.frequency_penalty !== undefined) generationConfig.frequencyPenalty = params.frequency_penalty;
        if (params.presence_penalty !== undefined) generationConfig.presencePenalty = params.presence_penalty;
    }
    if (params.top_k !== undefined) generationConfig.topK = params.top_k;
    if (params.top_p !== undefined) generationConfig.topP = params.top_p;
    if (params.temperature !== undefined) generationConfig.temperature = params.temperature;
    if (params.max_tokens !== undefined) generationConfig.maxOutputTokens = params.max_tokens;
    if (params.seed !== undefined) generationConfig.seed = params.seed;

    generationConfig.thinkingConfig = { includeThoughts: true };
    if (params.media_resolution) generationConfig.mediaResolution = params.media_resolution;
    if (params.stop_sequences?.length) generationConfig.stopSequences = params.stop_sequences;

    return generationConfig;
}

export function getSafetySettings() {
    return [
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_CIVIC_INTEGRITY', threshold: 'BLOCK_NONE' },
    ];
}

export function buildAntigravityBody(
    req: OpenAIChatCompletionRequest,
    config: ProxyConfig,
): {
    body: Record<string, any>;
    requestModel: string;
    requestedModel: string;
    stream: boolean;
    thoughtFormat: ThoughtFormat;
} {
    const { requestModel, requestedModel, params, stream, thoughtFormat } = resolveModelAndParams(req, config);
    const contents = parseGeminiChat(req.messages);
    const generationConfig = getGenerationConfig(params, requestModel);
    const safetySettings = getSafetySettings();
    const activeTools = params.active_tools || [];
    const tools: Record<string, any>[] = [];

    if (activeTools.includes('google_search')) tools.push({ google_search: {} });
    if (activeTools.includes('googleMaps')) tools.push({ googleMaps: {} });
    if (activeTools.includes('url_context')) tools.push({ url_context: {} });
    if (activeTools.includes('code_execution')) tools.push({ code_execution: {} });

    const body = {
        model: requestModel,
        requestType: 'agent',
        requestId: `agent-${crypto.randomUUID()}`,
        userAgent: 'antigravity',
        request: {
            contents,
            generationConfig,
            safetySettings,
            tools,
        },
    };

    return { body, requestModel, requestedModel, stream, thoughtFormat };
}

export function extractContent(response: GeminiResponse): { content: string; thoughts: string } {
    let content = '';
    let thoughts = '';
    const parts = response.candidates?.[0]?.content?.parts || [];
    for (const part of parts) {
        if (typeof part.text !== 'string' || !part.text) continue;
        if (part.thought) thoughts += part.text;
        else content += part.text;
    }
    return { content, thoughts };
}

export function formatNonStreamResponse(
    raw: any,
    requestedModel: string,
    thoughtFormat: ThoughtFormat = 'think',
) {
    const response = raw?.response as GeminiResponse | undefined;
    if (!response) {
        throw new Error('Invalid response from model');
    }
    const { content, thoughts } = extractContent(response);
    if (!content && !thoughts) {
        throw new Error('Empty response from model');
    }

    const message: Record<string, any> = { role: 'assistant' };
    if (thoughtFormat === 'reasoning_content') {
        message.content = content;
        if (thoughts.trim()) message.reasoning_content = thoughts.trim();
    } else {
        let combined = '';
        if (thoughts.trim()) {
            combined += `<think>\n${thoughts.trim()}\n</think>\n\n`;
        }
        combined += content;
        message.content = combined;
    }

    const usageMeta = response.usageMetadata;
    const usage = usageMeta
        ? {
              prompt_tokens: usageMeta.promptTokenCount ?? 0,
              completion_tokens: usageMeta.candidatesTokenCount ?? 0,
              total_tokens: usageMeta.totalTokenCount ?? (usageMeta.promptTokenCount ?? 0) + (usageMeta.candidatesTokenCount ?? 0),
          }
        : undefined;

    return {
        id: `chatcmpl-${crypto.randomUUID()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: requestedModel,
        choices: [
            {
                index: 0,
                message,
                finish_reason: 'stop',
            },
        ],
        ...(usage ? { usage } : {}),
    };
}

export async function* parseAntigravitySSE(
    body: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
): AsyncGenerator<any> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    const cancel = () => {
        void reader.cancel(signal?.reason).catch(() => {});
    };
    signal?.addEventListener('abort', cancel, { once: true });

    let buffer = '';
    let data: string[] = [];
    function consume(line: string): string | undefined {
        if (!line) {
            const message = data.length ? data.join('\n') : undefined;
            data = [];
            return message;
        }
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }

    try {
        while (true) {
            checkAborted(signal);
            const part = await abortable(reader.read(), signal);
            checkAborted(signal);
            buffer += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
            let newline: number;
            while ((newline = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, newline).replace(/\r$/, '');
                buffer = buffer.slice(newline + 1);
                const message = consume(line);
                if (message === '[DONE]') return;
                if (message) yield JSON.parse(message);
            }
            if (part.done) {
                if (buffer) consume(buffer.replace(/\r$/, ''));
                const message = consume('');
                if (message && message !== '[DONE]') yield JSON.parse(message);
                return;
            }
        }
    } finally {
        signal?.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

export async function createOpenAISSEStream(
    upstream: Response,
    requestedModel: string,
    thoughtFormat: ThoughtFormat = 'think',
    signal?: AbortSignal,
): Promise<{ stream: ReadableStream<Uint8Array>; finished: Promise<void> }> {
    if (!upstream.body) throw new Error('No response body');

    const completionId = `chatcmpl-${crypto.randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const encoder = new TextEncoder();

    const makeChunk = (delta: Record<string, any>, finishReason: string | null = null) =>
        encoder.encode(
            `data: ${JSON.stringify({
                id: completionId,
                object: 'chat.completion.chunk',
                created,
                model: requestedModel,
                choices: [{ index: 0, delta, finish_reason: finishReason }],
            })}\n\n`,
        );

    let finish!: () => void;
    const finished = new Promise<void>((resolve) => {
        finish = resolve;
    });

    async function* generateChunks(): AsyncGenerator<Uint8Array> {
        let thinking = false;
        let sentRole = false;
        let hasAnyOutput = false;

        const emitText = (text: string, isThought: boolean): Uint8Array => {
            const delta: Record<string, any> = {};
            if (!sentRole) {
                delta.role = 'assistant';
                sentRole = true;
            }
            if (isThought && thoughtFormat === 'reasoning_content') {
                delta.reasoning_content = text;
            } else {
                delta.content = text;
            }
            hasAnyOutput = true;
            return makeChunk(delta, null);
        };

        try {
            for await (const data of parseAntigravitySSE(upstream.body!, signal)) {
                if (data?.error) throw new StreamAPIError(Number(data.error.code) || 500);
                for (const part of data?.response?.candidates?.[0]?.content?.parts || []) {
                    if (typeof part.text !== 'string' || !part.text) continue;
                    if (thoughtFormat === 'think') {
                        if (part.thought && !thinking) {
                            thinking = true;
                            yield emitText('<think>\n', false);
                        } else if (!part.thought && thinking) {
                            thinking = false;
                            yield emitText('\n</think>\n\n', false);
                        }
                        yield emitText(part.text, false);
                    } else {
                        yield emitText(part.text, Boolean(part.thought));
                    }
                }
            }
            if (thinking && thoughtFormat === 'think') {
                yield emitText('\n</think>\n\n', false);
            }
            if (!hasAnyOutput) {
                throw new Error('Empty response from model');
            }
            yield makeChunk({}, 'stop');
            yield encoder.encode('data: [DONE]\n\n');
        } finally {
            finish();
        }
    }

    const iterator = generateChunks();
    // Wait for first chunk before committing the account so router can fail over on upstream errors
    const first = await iterator.next();
    if (first.done) {
        finish();
        throw new Error('Empty response from model');
    }

    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(first.value);
        },
        async pull(controller) {
            try {
                const next = await iterator.next();
                if (next.done) controller.close();
                else controller.enqueue(next.value);
            } catch (error) {
                controller.error(error);
            }
        },
        async cancel() {
            await iterator.return(undefined);
            finish();
        },
    });

    return { stream, finished };
}

export function buildOpenAIModelsList() {
    const created = 1700000000;
    const data: Array<{ id: string; object: 'model'; created: number; owned_by: string }> = [];

    for (const profileId of PROFILE_MODEL_IDS) {
        data.push({ id: profileId, object: 'model', created, owned_by: 'risu-antigravity-profile' });
    }

    for (const model of MODELS) {
        data.push({ id: model.id, object: 'model', created, owned_by: 'google-antigravity' });
        const levels = getReasoningLevels(model.id);
        for (const level of levels) {
            data.push({ id: `${model.id}:${level}`, object: 'model', created, owned_by: 'google-antigravity' });
        }
    }

    return { object: 'list' as const, data };
}
