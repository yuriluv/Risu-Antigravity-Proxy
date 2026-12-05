<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import type {
    ModelCatalog,
    ModelInfo,
    ModelParameters,
    ReasoningLevel,
    ThoughtFormat,
  } from '../lib/types';
  import { getModelReasoningLevels, isModelInCatalog } from '../lib/usage';

  export let models: ModelInfo[] = [];
  export let catalog: ModelCatalog | undefined = undefined;
  export let hasAccount = false;
  export let currentModelId = '';
  export let currentReasoningLevel: ReasoningLevel | undefined = undefined;
  export let currentParams: ModelParameters = {};

  const dispatch = createEventDispatcher<{ saveConfig: void }>();

  let showOlderModels = false;
  let stopInput = '';
  let lastStopKey = '';

  $: {
    const joined = (currentParams.stop_sequences || []).join(', ');
    if (joined !== lastStopKey) {
      lastStopKey = joined;
      stopInput = joined;
    }
  }

  $: visibleModels = models.filter(
    (m) => (showOlderModels || m.isLatest || m.id === currentModelId) && isModelInCatalog(m, catalog),
  );
  $: selectedModel = models.find((m) => m.id === currentModelId);
  $: reasoningLevels = getModelReasoningLevels(selectedModel, catalog);
  $: supportsPenalties = selectedModel?.supportsPenalties !== false;
  $: thoughtFormat = (currentParams.thought_format || 'think') as ThoughtFormat;

  function onModelChange() {
    const nextModel = models.find((m) => m.id === currentModelId);
    const allowed = getModelReasoningLevels(nextModel, catalog);
    if (allowed.length) {
      if (!currentReasoningLevel || !allowed.includes(currentReasoningLevel)) {
        currentReasoningLevel = nextModel?.defaultReasoningLevel && allowed.includes(nextModel.defaultReasoningLevel)
          ? nextModel.defaultReasoningLevel
          : allowed[allowed.length - 1];
      }
    } else {
      currentReasoningLevel = undefined;
    }
    save();
  }

  function onThoughtFormatChange(e: Event) {
    currentParams.thought_format = (e.currentTarget as HTMLSelectElement).value as ThoughtFormat;
    save();
  }

  function save() {
    dispatch('saveConfig');
  }

  function toggleNumberParam(key: 'temperature' | 'top_p' | 'top_k' | 'max_tokens' | 'frequency_penalty' | 'presence_penalty' | 'seed', defaultVal: number) {
    if (currentParams[key] !== undefined) {
      currentParams[key] = undefined;
    } else {
      currentParams[key] = defaultVal;
    }
    save();
  }

  function updateStopSequences() {
    const items = stopInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    currentParams.stop_sequences = items.length ? items : undefined;
    lastStopKey = (currentParams.stop_sequences || []).join(', ');
    save();
  }

  function toggleTool(tool: 'google_search' | 'googleMaps' | 'url_context' | 'code_execution') {
    const tools = currentParams.active_tools ?? [];
    if (tools.includes(tool)) {
      currentParams.active_tools = tools.filter((t) => t !== tool);
    } else {
      currentParams.active_tools = [...tools, tool];
    }
    save();
  }
</script>

<div class="max-w-3xl mx-auto p-4 sm:p-6 space-y-6">
  <!-- Model Selection -->
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <label for="model-config" class="text-sm font-medium text-zinc-300">Model Configuration</label>
      <div class="flex items-center gap-3">
        <label for="older-models-toggle" class="text-sm text-zinc-400">Show older models</label>
        <button
          id="older-models-toggle"
          type="button"
          role="switch"
          aria-checked={showOlderModels}
          class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors {showOlderModels ? 'bg-blue-600' : 'bg-zinc-700'}"
          on:click={() => (showOlderModels = !showOlderModels)}
        >
          <span
            class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform shadow-sm {showOlderModels ? 'translate-x-6' : 'translate-x-1'}"
          />
        </button>
      </div>
    </div>

    <select
      id="model-config"
      bind:value={currentModelId}
      on:change={onModelChange}
      class="w-full px-4 py-2.5 bg-[#252528] border border-zinc-700 rounded-xl text-white focus:outline-none focus:border-blue-500 transition-colors"
    >
      {#if !visibleModels.some((m) => m.id === currentModelId)}
        <option value={currentModelId}>{currentModelId || (hasAccount ? 'Select model' : 'Sign in to load models')}</option>
      {/if}
      {#each visibleModels as model}
        <option value={model.id}>{model.displayName}</option>
      {/each}
    </select>

    {#if reasoningLevels.length > 0}
      <div class="space-y-2">
        <label for="model-reasoning" class="text-sm font-medium text-zinc-300">Reasoning Level</label>
        <select
          id="model-reasoning"
          bind:value={currentReasoningLevel}
          on:change={save}
          class="w-full px-4 py-2.5 bg-[#252528] border border-zinc-700 rounded-xl text-white focus:outline-none focus:border-blue-500 transition-colors"
        >
          {#each reasoningLevels as level}
            <option value={level}>
              {level === 'low' ? 'Low' : level === 'medium' ? 'Medium' : level === 'xhigh' ? 'XHigh' : 'High'}
            </option>
          {/each}
        </select>
      </div>
    {/if}
  </div>

  <!-- Streaming & Thought Format -->
  <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <div class="flex items-center justify-between px-4 py-3 bg-[#252528] rounded-xl border border-zinc-800">
      <div>
        <div class="text-sm font-medium text-zinc-200">Streaming Default</div>
        <div class="text-xs text-zinc-400">Used if client omits stream</div>
      </div>
      <button
        type="button"
        class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors {currentParams.use_stream ? 'bg-blue-600' : 'bg-zinc-700'}"
        on:click={() => {
          currentParams.use_stream = !currentParams.use_stream;
          save();
        }}
      >
        <span
          class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform {currentParams.use_stream ? 'translate-x-6' : 'translate-x-1'}"
        />
      </button>
    </div>

    <div class="flex items-center justify-between px-4 py-3 bg-[#252528] rounded-xl border border-zinc-800 gap-3">
      <div>
        <div class="text-sm font-medium text-zinc-200">Thought Format</div>
        <div class="text-xs text-zinc-400">RisuAI works best with &lt;think&gt;</div>
      </div>
      <select
        value={thoughtFormat}
        on:change={onThoughtFormatChange}
        class="px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
      >
        <option value="think">&lt;think&gt; tags</option>
        <option value="reasoning_content">reasoning_content</option>
      </select>
    </div>
  </div>

  <!-- Numeric Parameters -->
  <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <!-- Temperature -->
    <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-zinc-300">Temperature</span>
        <button
          type="button"
          class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.temperature !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
          on:click={() => toggleNumberParam('temperature', 1.0)}
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.temperature !== undefined ? 'translate-x-4' : 'translate-x-1'}"
          />
        </button>
      </div>
      {#if currentParams.temperature !== undefined}
        <input
          type="number"
          step="0.05"
          min="0"
          max="2"
          bind:value={currentParams.temperature}
          on:change={save}
          class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
        />
      {/if}
    </div>

    <!-- Top P -->
    <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-zinc-300">Top P</span>
        <button
          type="button"
          class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.top_p !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
          on:click={() => toggleNumberParam('top_p', 0.95)}
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.top_p !== undefined ? 'translate-x-4' : 'translate-x-1'}"
          />
        </button>
      </div>
      {#if currentParams.top_p !== undefined}
        <input
          type="number"
          step="0.05"
          min="0"
          max="1"
          bind:value={currentParams.top_p}
          on:change={save}
          class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
        />
      {/if}
    </div>

    <!-- Top K -->
    <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-zinc-300">Top K</span>
        <button
          type="button"
          class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.top_k !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
          on:click={() => toggleNumberParam('top_k', 40)}
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.top_k !== undefined ? 'translate-x-4' : 'translate-x-1'}"
          />
        </button>
      </div>
      {#if currentParams.top_k !== undefined}
        <input
          type="number"
          step="1"
          min="1"
          bind:value={currentParams.top_k}
          on:change={save}
          class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
        />
      {/if}
    </div>

    <!-- Max Tokens -->
    <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-zinc-300">Max Output Tokens</span>
        <button
          type="button"
          class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.max_tokens !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
          on:click={() => toggleNumberParam('max_tokens', 8192)}
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.max_tokens !== undefined ? 'translate-x-4' : 'translate-x-1'}"
          />
        </button>
      </div>
      {#if currentParams.max_tokens !== undefined}
        <input
          type="number"
          step="128"
          min="1"
          bind:value={currentParams.max_tokens}
          on:change={save}
          class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
        />
      {/if}
    </div>

    {#if supportsPenalties}
      <!-- Frequency Penalty -->
      <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-sm font-medium text-zinc-300">Frequency Penalty</span>
          <button
            type="button"
            class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.frequency_penalty !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
            on:click={() => toggleNumberParam('frequency_penalty', 0)}
          >
            <span
              class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.frequency_penalty !== undefined ? 'translate-x-4' : 'translate-x-1'}"
            />
          </button>
        </div>
        {#if currentParams.frequency_penalty !== undefined}
          <input
            type="number"
            step="0.1"
            min="-2"
            max="2"
            bind:value={currentParams.frequency_penalty}
            on:change={save}
            class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
          />
        {/if}
      </div>

      <!-- Presence Penalty -->
      <div class="bg-[#252528] rounded-xl border border-zinc-800 p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-sm font-medium text-zinc-300">Presence Penalty</span>
          <button
            type="button"
            class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors {currentParams.presence_penalty !== undefined ? 'bg-blue-600' : 'bg-zinc-700'}"
            on:click={() => toggleNumberParam('presence_penalty', 0)}
          >
            <span
              class="inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform {currentParams.presence_penalty !== undefined ? 'translate-x-4' : 'translate-x-1'}"
            />
          </button>
        </div>
        {#if currentParams.presence_penalty !== undefined}
          <input
            type="number"
            step="0.1"
            min="-2"
            max="2"
            bind:value={currentParams.presence_penalty}
            on:change={save}
            class="w-full px-3 py-1.5 bg-[#1e1e20] border border-zinc-700 rounded-lg text-sm text-white"
          />
        {/if}
      </div>
    {/if}
  </div>

  <!-- Stop Sequences & Media Resolution -->
  <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <div class="space-y-2">
      <label for="stop-seq" class="block text-sm font-medium text-zinc-300">Stop Sequences (comma-separated)</label>
      <input
        id="stop-seq"
        type="text"
        bind:value={stopInput}
        on:blur={updateStopSequences}
        placeholder="e.g. ###, END"
        class="w-full px-4 py-2 bg-[#252528] border border-zinc-700 rounded-xl text-sm text-white focus:outline-none focus:border-blue-500"
      />
    </div>

    <div class="space-y-2">
      <label for="media-resolution" class="block text-sm font-medium text-zinc-300">Media Resolution</label>
      <select
        id="media-resolution"
        bind:value={currentParams.media_resolution}
        on:change={save}
        class="w-full px-4 py-2 bg-[#252528] border border-zinc-700 rounded-xl text-sm text-white focus:outline-none focus:border-blue-500"
      >
        <option value={undefined}>Default</option>
        <option value="media_resolution_low">Low</option>
        <option value="media_resolution_medium">Medium</option>
        <option value="media_resolution_high">High</option>
      </select>
    </div>
  </div>

  <!-- Active Tools -->
  <div class="space-y-3">
    <span class="block text-sm font-medium text-zinc-300">Active Tools</span>
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {#each [
        { id: 'google_search', label: 'Google Search' },
        { id: 'googleMaps', label: 'Google Maps' },
        { id: 'url_context', label: 'URL Context' },
        { id: 'code_execution', label: 'Code Execution' },
      ] as tool}
        {@const enabled = currentParams.active_tools?.includes(tool.id)}
        <div class="flex items-center justify-between px-4 py-3 bg-[#252528] rounded-xl border border-zinc-800">
          <span class="text-sm font-medium text-zinc-200">{tool.label}</span>
          <button
            type="button"
            class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors {enabled ? 'bg-blue-600' : 'bg-zinc-700'}"
            on:click={() => toggleTool(tool.id)}
          >
            <span
              class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform {enabled ? 'translate-x-6' : 'translate-x-1'}"
            />
          </button>
        </div>
      {/each}
    </div>
  </div>
</div>
