<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type { ConfiguredRequestType } from '../lib/types';

  export let activeTab: ConfiguredRequestType;
  export let port = 6002;
  export let apiKey = '';

  const dispatch = createEventDispatcher<{ saveApiKey: string }>();

  let keyInput = '';
  let lastSyncedKey = '';
  let showKey = false;
  let copiedField = '';
  let saving = false;

  let testing = false;
  let testResult: {
    ok: boolean;
    status?: number;
    latencyMs: number;
    model: string;
    content?: string;
    reasoning?: string;
    error?: string;
  } | null = null;

  $: if (apiKey !== lastSyncedKey) {
    lastSyncedKey = apiKey;
    keyInput = apiKey;
  }

  $: origin = typeof window !== 'undefined' && window.location.port !== '5173'
    ? window.location.origin
    : `http://localhost:${port}`;
  $: baseUrl = `${origin}/v1`;
  $: profileModelId = `antigravity-${activeTab}`;

  async function copyValue(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      copiedField = field;
      setTimeout(() => {
        if (copiedField === field) copiedField = '';
      }, 1500);
    } catch {
      /* Clipboard may be unavailable on non-HTTPS origins */
    }
  }

  async function saveKey() {
    saving = true;
    try {
      dispatch('saveApiKey', keyInput.trim());
    } finally {
      saving = false;
    }
  }

  async function runConnectionTest() {
    testing = true;
    testResult = null;
    const started = performance.now();
    const targetModel = profileModelId;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const effectiveKey = apiKey || keyInput.trim();
      if (effectiveKey) {
        headers.Authorization = `Bearer ${effectiveKey}`;
      }
      const res = await fetch('/v1/chat/completions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: targetModel,
          messages: [{ role: 'user', content: 'hi' }],
          stream: false,
        }),
      });
      const latencyMs = Math.round(performance.now() - started);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        testResult = {
          ok: false,
          status: res.status,
          latencyMs,
          model: targetModel,
          error: (data as any)?.error?.message || `HTTP ${res.status}`,
        };
        return;
      }
      const msg = (data as any)?.choices?.[0]?.message;
      testResult = {
        ok: true,
        status: res.status,
        latencyMs,
        model: (data as any)?.model || targetModel,
        content: typeof msg?.content === 'string' ? msg.content : JSON.stringify(data),
        reasoning: typeof msg?.reasoning_content === 'string' ? msg.reasoning_content : undefined,
      };
    } catch (e: any) {
      testResult = {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        model: targetModel,
        error: e?.message || 'Network error',
      };
    } finally {
      testing = false;
    }
  }
</script>

<div class="bg-[#252528] border border-zinc-800 rounded-xl p-4 sm:p-5 space-y-4">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div>
      <h3 class="text-sm font-semibold text-zinc-100">RisuAI Custom (OpenAI-compatible) Connection</h3>
      <p class="text-xs text-zinc-400 mt-0.5">
        Copy these values into RisuAI → Settings → Bot / Model → Custom (OpenAI).
      </p>
    </div>
    <div class="flex items-center gap-2">
      <span class="px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
        Tab: {activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}
      </span>
      <button
        type="button"
        disabled={testing}
        class="px-3 py-1 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors flex items-center gap-1.5"
        on:click={runConnectionTest}
      >
        {#if testing}
          <span class="inline-block h-3 w-3 rounded-full border-2 border-white/30 border-t-white animate-spin"></span>
          <span>Testing…</span>
        {:else}
          <span>Test ("hi")</span>
        {/if}
      </button>
    </div>
  </div>

  <div class="grid grid-cols-1 lg:grid-cols-3 gap-3">
    <!-- Base URL -->
    <div class="bg-[#1e1e20] border border-zinc-800 rounded-lg p-3 space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-medium text-zinc-400 uppercase tracking-wider">Base URL</span>
        <button
          type="button"
          class="text-xs px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          on:click={() => copyValue('url', baseUrl)}
        >
          {copiedField === 'url' ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <div class="font-mono text-xs text-blue-300 break-all select-all">{baseUrl}</div>
    </div>

    <!-- Model ID -->
    <div class="bg-[#1e1e20] border border-zinc-800 rounded-lg p-3 space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-medium text-zinc-400 uppercase tracking-wider">Model ID ({activeTab})</span>
        <button
          type="button"
          class="text-xs px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          on:click={() => copyValue('model', profileModelId)}
        >
          {copiedField === 'model' ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <div class="font-mono text-xs text-emerald-300 break-all select-all">{profileModelId}</div>
    </div>

    <!-- Local API Key -->
    <div class="bg-[#1e1e20] border border-zinc-800 rounded-lg p-3 space-y-1.5">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[11px] font-medium text-zinc-400 uppercase tracking-wider">Local API Key (Optional)</span>
        <div class="flex items-center gap-1">
          {#if apiKey}
            <button
              type="button"
              class="text-xs px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
              on:click={() => copyValue('key', apiKey)}
            >
              {copiedField === 'key' ? 'Copied!' : 'Copy'}
            </button>
          {/if}
        </div>
      </div>
      <div class="flex items-center gap-1.5">
        {#if showKey}
          <input
            type="text"
            bind:value={keyInput}
            placeholder="Leave empty to allow without key"
            class="flex-1 min-w-0 px-2.5 py-1 bg-[#252528] border border-zinc-700 rounded text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
          />
        {:else}
          <input
            type="password"
            bind:value={keyInput}
            placeholder="Leave empty to allow without key"
            class="flex-1 min-w-0 px-2.5 py-1 bg-[#252528] border border-zinc-700 rounded text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
          />
        {/if}
        <button
          type="button"
          class="px-2 py-1 text-xs rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
          on:click={() => (showKey = !showKey)}
          title={showKey ? 'Hide' : 'Show'}
        >
          {showKey ? 'Hide' : 'Show'}
        </button>
        <button
          type="button"
          disabled={saving || keyInput.trim() === apiKey}
          class="px-2.5 py-1 text-xs rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium transition-colors"
          on:click={saveKey}
        >
          Save
        </button>
      </div>
    </div>
  </div>

  {#if testResult}
    <div
      class="rounded-lg border p-3 text-xs space-y-1.5 {testResult.ok
        ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-100'
        : 'bg-red-950/30 border-red-800/60 text-red-100'}"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2 font-medium">
          <span>{testResult.ok ? '● Connection OK' : '● Connection Failed'}</span>
          <span class="text-[11px] opacity-75">
            {testResult.model} · {testResult.status ? `HTTP ${testResult.status} · ` : ''}{testResult.latencyMs}ms
          </span>
        </div>
        <button
          type="button"
          class="opacity-70 hover:opacity-100 px-1"
          on:click={() => (testResult = null)}
          aria-label="Dismiss test result"
        >
          ✕
        </button>
      </div>
      {#if testResult.ok}
        {#if testResult.reasoning}
          <div class="font-mono text-[11px] text-zinc-300 bg-black/30 rounded p-2 whitespace-pre-wrap break-words max-h-28 overflow-y-auto">
            [reasoning] {testResult.reasoning}
          </div>
        {/if}
        <div class="font-mono text-[11px] text-zinc-100 bg-black/30 rounded p-2 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
          {testResult.content}
        </div>
      {:else}
        <div class="font-mono text-[11px] text-red-200 break-words">{testResult.error}</div>
      {/if}
    </div>
  {/if}
</div>
