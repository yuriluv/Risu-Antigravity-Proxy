<script lang="ts">
  import { createEventDispatcher, onMount } from 'svelte';
  import AccountAvatar from './AccountAvatar.svelte';
  import type { AdminStatus, QuotaGroup, RoutingMode } from '../lib/types';
  import {
    limitingFraction,
    quotaGroupLabel,
    quotaWindowLabel,
    remainingLabel,
    resetLabel,
    updatedLabel,
  } from '../lib/usage';

  export let status: AdminStatus | null = null;
  export let busy = false;

  const dispatch = createEventDispatcher<{
    login: void;
    refresh: void;
    refreshToken: string;
    activate: string;
    logout: string;
    routingMode: RoutingMode;
    routingIncluded: { accountId: string; included: boolean };
  }>();

  let opened = false;
  let now = Date.now();

  $: accounts = status?.accounts || [];
  $: active = status?.activeAccount || null;
  $: currentStatus = active ? status?.statuses[active.id] : undefined;
  $: automatic = status?.routing.mode !== 'manual';
  $: refreshing = busy || Object.values(status?.statuses || {}).some((s) => s.loading);
  $: columns = [
    ...new Set(
      accounts.flatMap((acc) => (status?.statuses[acc.id]?.quota || []).map((g) => g.displayName)),
    ),
  ];

  export function close() {
    opened = false;
  }

  function groupTitle(group: QuotaGroup): string {
    const fraction = limitingFraction(group);
    const bucket = group.buckets.find((b) => b.remainingFraction === fraction);
    const reset = bucket ? resetLabel(bucket.resetTime, now) : '';
    return `${quotaGroupLabel(group)} · ${remainingLabel(fraction)} left${
      bucket ? ` · ${quotaWindowLabel(bucket)}` : ''
    }${reset ? ` · resets in ${reset}` : ''}`;
  }

  function onRoutingModeChange(e: Event) {
    dispatch('routingMode', (e.currentTarget as HTMLSelectElement).value as RoutingMode);
  }

  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 15_000);
    return () => clearInterval(timer);
  });
</script>

<div class="relative text-xs text-zinc-200">
  <button
    type="button"
    class="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-white/5 transition-colors max-w-[230px]"
    aria-haspopup="dialog"
    aria-expanded={opened}
    on:click|stopPropagation={() => (opened = !opened)}
  >
    <AccountAvatar
      name={active?.name}
      email={active?.email}
      picture={active?.picture}
    />
    <span class="flex flex-col text-left min-w-0">
      <span class="text-xs font-medium truncate">
        {active?.name || active?.email || (accounts.length ? 'Choose account' : 'Sign in')}
      </span>
      <span class="text-[10px] text-zinc-400 truncate">
        {active ? active.tierLabel : 'Antigravity'}
      </span>
    </span>
    <svg class="w-3.5 h-3.5 text-zinc-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
      <path d="m6 9 6 6 6-6" />
    </svg>
  </button>

  {#if opened}
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div
      class="absolute right-0 mt-2 w-[380px] sm:w-[420px] max-w-[calc(100vw-24px)] max-h-[80vh] overflow-y-auto bg-[#232326] border border-white/10 rounded-xl shadow-2xl z-50"
      on:click|stopPropagation
    >
      <div class="flex items-center justify-between px-4 py-3 border-b border-white/5">
        <div class="font-medium truncate">
          Usage
          {#if active}
            <span class="text-zinc-400 font-normal"> · {active.name || active.email}</span>
          {/if}
        </div>
        {#if accounts.length}
          <div class="flex items-center gap-1.5 text-[10px] text-zinc-400">
            <span>{currentStatus?.quotaError ? 'Refresh failed' : updatedLabel(currentStatus?.quotaUpdatedAt, now)}</span>
            <button
              type="button"
              class="p-1 rounded hover:bg-white/10 text-zinc-300"
              disabled={refreshing}
              title="Refresh usage and models"
              on:click={() => dispatch('refresh')}
            >
              <svg class:animate-spin={refreshing} class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M20 7v5h-5M4 17v-5h5" />
                <path d="M6 7a7 7 0 0 1 11-1l3 6M4 12l3 6a7 7 0 0 0 11-1" />
              </svg>
            </button>
          </div>
        {/if}
      </div>

      {#if active}
        <div class="px-4 py-3 space-y-3 border-b border-white/5">
          {#if currentStatus?.quota?.length}
            {#each currentStatus.quota as group}
              <div class="space-y-1.5">
                <div class="text-[11px] font-medium text-zinc-200">{quotaGroupLabel(group)}</div>
                {#each group.buckets as bucket}
                  <div class="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>
                      {quotaWindowLabel(bucket)}
                      {#if resetLabel(bucket.resetTime, now)}
                        <span class="text-zinc-500"> · {resetLabel(bucket.resetTime, now)}</span>
                      {/if}
                    </span>
                    <span class="text-zinc-200 tabular-nums">{remainingLabel(bucket.remainingFraction)} left</span>
                  </div>
                  <div class="h-1 bg-white/10 rounded overflow-hidden">
                    <div
                      class="h-full rounded transition-all {(bucket.remainingFraction ?? 1) <= 0.2 ? 'bg-amber-500' : 'bg-emerald-500'}"
                      style="width: {(bucket.remainingFraction ?? 0) * 100}%"
                    ></div>
                  </div>
                {/each}
              </div>
            {/each}
          {:else}
            <p class="text-[11px] text-zinc-400">
              {currentStatus?.loading ? 'Loading usage…' : currentStatus?.quotaError || 'No usage limits reported.'}
            </p>
          {/if}
        </div>
      {/if}

      {#if accounts.length}
        <div class="px-4 py-2.5 border-b border-white/5 space-y-1.5">
          <div class="flex items-center justify-between">
            <label for="routing-mode" class="text-[11px] text-zinc-300">Account routing</label>
            <select
              id="routing-mode"
              value={status?.routing.mode || 'manual'}
              on:change={onRoutingModeChange}
              class="bg-zinc-900 border border-white/10 rounded px-2 py-1 text-[11px] text-zinc-200"
            >
              <option value="manual">Manual</option>
              <option value="fallback">Fallback</option>
              <option value="round-robin">Round-robin</option>
            </select>
          </div>
          {#if automatic}
            <p class="text-[10px] text-zinc-400">
              {status?.routing.mode === 'fallback'
                ? 'Keep using a successful account until it fails.'
                : 'Rotate requests across checked accounts.'}
            </p>
          {/if}
        </div>

        <div class="p-2 space-y-1">
          {#each accounts as account (account.id)}
            {@const accStatus = status?.statuses[account.id]}
            <div
              class="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/5 {account.id === active?.id ? 'bg-white/5' : ''}"
            >
              {#if automatic}
                <input
                  type="checkbox"
                  checked={!status?.routing.excludedAccountIds.includes(account.id)}
                  on:change={(e) =>
                    dispatch('routingIncluded', { accountId: account.id, included: e.currentTarget.checked })}
                  class="accent-blue-500"
                />
              {/if}
              <button
                type="button"
                class="flex-1 flex items-center justify-between gap-2 text-left min-w-0"
                on:click={() => dispatch('activate', account.id)}
              >
                <div class="flex items-center gap-2 min-w-0">
                  <span class="w-3 text-blue-400 text-[11px] shrink-0">
                    {account.id === active?.id && !automatic ? '✓' : ''}
                  </span>
                  <AccountAvatar name={account.name} email={account.email} picture={account.picture} />
                  <div class="min-w-0">
                    <div class="flex items-center gap-1.5">
                      <span class="text-[11px] font-medium truncate">{account.name || account.email}</span>
                      <span class="text-[9px] px-1 py-0.5 rounded bg-white/5 text-zinc-400 shrink-0">
                        {account.tierLabel}
                      </span>
                    </div>
                    <div class="text-[10px] text-zinc-400 truncate">{account.email}</div>
                  </div>
                </div>
                {#if columns.length}
                  <div class="flex items-center gap-2 shrink-0">
                    {#each columns as col}
                      {@const g = accStatus?.quota?.find((item) => item.displayName === col)}
                      <span class="text-[10px] text-zinc-300 tabular-nums" title={g ? groupTitle(g) : ''}>
                        {g ? remainingLabel(limitingFraction(g)) : '—'}
                      </span>
                    {/each}
                  </div>
                {/if}
              </button>
              <button
                type="button"
                class="p-1 text-zinc-500 hover:text-blue-400 rounded"
                title="Refresh token"
                on:click={() => dispatch('refreshToken', account.id)}
              >
                ↻
              </button>
              <button
                type="button"
                class="p-1 text-zinc-500 hover:text-red-400 rounded"
                title="Remove account"
                on:click={() => dispatch('logout', account.id)}
              >
                ✕
              </button>
            </div>
          {/each}
        </div>
      {:else}
        <p class="px-4 py-4 text-xs text-zinc-400">
          No Google account connected yet. Add an account to start proxying requests.
        </p>
      {/if}

      <div class="px-4 py-2.5 border-t border-white/5">
        <button
          type="button"
          class="w-full py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
          on:click={() => {
            opened = false;
            dispatch('login');
          }}
        >
          + {accounts.length ? 'Add Google Account' : 'Sign in with Google'}
        </button>
      </div>
    </div>
  {/if}
</div>
