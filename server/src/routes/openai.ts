import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { storage } from '../store/storage.js';
import { AntigravityManager } from '../antigravity/api.js';
import { accountRouter } from '../antigravity/router.js';
import {
    buildAntigravityBody,
    buildOpenAIModelsList,
    createOpenAISSEStream,
    formatNonStreamResponse,
    StreamAPIError,
    type OpenAIChatCompletionRequest,
} from '../adapter/openai.js';

function openAIError(message: string, type = 'api_error', code: string | number | null = null) {
    return { error: { message, type, param: null, code } };
}

export function createOpenAIRoutes(): Hono {
    const app = new Hono();

    app.use(
        '*',
        cors({
            origin: '*',
            allowMethods: ['GET', 'POST', 'OPTIONS'],
            allowHeaders: ['Content-Type', 'Authorization'],
        }),
    );

    app.use('*', async (c, next) => {
        if (c.req.method === 'OPTIONS') {
            return c.body(null, 204);
        }
        const config = await storage.readConfig();
        if (config.apiKey) {
            const auth = c.req.header('authorization') || '';
            const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
            if (token !== config.apiKey) {
                return c.json(openAIError('Invalid or missing API key.', 'invalid_request_error', 'invalid_api_key'), 401);
            }
        }
        await next();
    });

    app.get('/models', (c) => {
        return c.json(buildOpenAIModelsList());
    });

    app.post('/chat/completions', async (c) => {
        let reqBody: OpenAIChatCompletionRequest;
        try {
            reqBody = await c.req.json<OpenAIChatCompletionRequest>();
        } catch {
            return c.json(openAIError('Invalid JSON request body.', 'invalid_request_error', 'invalid_json'), 400);
        }

        if (!reqBody || typeof reqBody.model !== 'string' || !Array.isArray(reqBody.messages)) {
            return c.json(
                openAIError('Request must include "model" (string) and "messages" (array).', 'invalid_request_error'),
                400,
            );
        }

        const config = await storage.readConfig();
        const { body, requestModel, requestedModel, stream, thoughtFormat } = buildAntigravityBody(reqBody, config);

        type AttemptResult =
            | { ok: true; stream: ReadableStream<Uint8Array> }
            | { ok: true; json: any }
            | { ok: false; status: number; message: string };

        try {
            const result = await accountRouter.execute<AttemptResult>(
                requestModel,
                async (accountId, attemptSignal) => {
                    if (!stream) {
                        const upstream = await AntigravityManager.fetchGeneration(
                            'generateContent',
                            body,
                            attemptSignal,
                            accountId,
                        );
                        const headers = Object.fromEntries(upstream.headers.entries());
                        if (!upstream.ok) {
                            const text = await upstream.text().catch(() => '');
                            return {
                                value: {
                                    ok: false,
                                    status: upstream.status,
                                    message: `Upstream error (${upstream.status}): ${text || upstream.statusText}`,
                                },
                                status: upstream.status,
                                headers,
                            };
                        }
                        const raw = await upstream.json();
                        const formatted = formatNonStreamResponse(raw, requestedModel, thoughtFormat);
                        return { value: { ok: true, json: formatted }, status: 200, headers };
                    }

                    const upstream = await AntigravityManager.fetchGeneration(
                        'streamGenerateContent?alt=sse',
                        body,
                        attemptSignal,
                        accountId,
                    );
                    const headers = Object.fromEntries(upstream.headers.entries());
                    if (!upstream.ok) {
                        const text = await upstream.text().catch(() => '');
                        return {
                            value: {
                                ok: false,
                                status: upstream.status,
                                message: `Upstream error (${upstream.status}): ${text || upstream.statusText}`,
                            },
                            status: upstream.status,
                            headers,
                        };
                    }

                    try {
                        const { stream: sseStream, finished } = await createOpenAISSEStream(
                            upstream,
                            requestedModel,
                            thoughtFormat,
                            attemptSignal,
                        );
                        return {
                            value: { ok: true, stream: sseStream },
                            status: 200,
                            headers,
                            finished,
                        };
                    } catch (err) {
                        if (err instanceof StreamAPIError) {
                            return {
                                value: { ok: false, status: err.status, message: err.message },
                                status: err.status,
                                headers,
                            };
                        }
                        throw err;
                    }
                },
                c.req.raw.signal,
            );

            if (!result.ok) {
                const status = result.status >= 400 && result.status <= 599 ? (result.status as any) : 502;
                return c.json(openAIError(result.message, 'upstream_error', result.status), status);
            }

            if ('stream' in result) {
                return new Response(result.stream, {
                    status: 200,
                    headers: {
                        'Content-Type': 'text/event-stream; charset=utf-8',
                        'Cache-Control': 'no-cache, no-transform',
                        Connection: 'keep-alive',
                        'Access-Control-Allow-Origin': '*',
                    },
                });
            }

            return c.json(result.json, 200);
        } catch (err: any) {
            if (c.req.raw.signal.aborted || err?.name === 'AbortError') {
                return c.body(null, 499 as any);
            }
            const message = err instanceof Error ? err.message : 'Internal proxy error.';
            return c.json(openAIError(message, 'api_error', 500), 500);
        }
    });

    return app;
}
