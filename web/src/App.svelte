<script lang="ts">
  import { onMount } from 'svelte';
  import antigravityLogo from './assets/antigravity-logo.svg';
  import AccountMenu from './components/AccountMenu.svelte';
  import RequestTypeSidebar from './components/RequestTypeSidebar.svelte';
  import ModelSettings from './components/ModelSettings.svelte';
  import RisuConnectCard from './components/RisuConnectCard.svelte';
  import { adminApi } from './lib/api';
  import { formatExpiry, formatUptime, mergeCatalogs } from './lib/usage';
  import {
    REQUEST_TYPES,
    type AdminStatus,
    type ConfiguredRequestType,
    type ModelInfo,
    type ModelParameters,
    type ProxyConfig,
    type ReasoningLevel,
    type RoutingMode,
  } from './lib/types';

  let status: AdminStatus | null = null;
  let config: ProxyConfig = { version: 3, requests: {} };
  let models: ModelInfo[] = [];

  let activeTab: ConfiguredRequestType = 'chat';
  let currentModelId = 'gemini-3.8-flash';
  let currentReasoningLevel: ReasoningLevel | undefined = 'high';
  let currentParams: ModelParameters = {};

  let busy = false;
  let toast = '';
  let toastError = false;
  let accountMenu: AccountMenu;
  let fileInput: HTMLInputElement;

  // Login modal state
  let showLoginModal = false;
  let loginTab: 'oauth' | 'token' = 'oauth';
  let oauthUrl = '';
  let callbackUrlInput = '';
  let refreshTokenInput = '';
  let loginError = '';
  let loginBusy = false;

  // Paste backup modal
  let showPasteBackup = false;
  let pasteBackupText = '';

  function showToast(msg: string, isError = false) {
    toast = msg;
    toastError = isError;
    setTimeout(() => {
      if (toast === msg) toast = '';
    }, 3000);
  }

  function loadTabConfig(tab: ConfiguredRequestType) {
    const saved = config.requests?.[tab];
    if (saved) {
      currentModelId = saved.model_id;
      currentReasoningLevel = saved.reasoning_level;
      currentParams = { ...saved.parameters };
    } else {
      currentModelId = 'gemini-3.8-flash';
      currentReasoningLevel = 'high';
      currentParams = { use_stream: true, thought_format: 'think' };
    }
  }

  async function loadAll() {
    try {
      const [s, cfgRes] = await Promise.all([adminApi.getStatus(), adminApi.getConfig()]);
      status = s;
      config = cfgRes.config;
      models = cfgRes.models;
      loadTabConfig(activeTab);
    } catch (e: any) {
      showToast(e?.message || 'Failed to load server state.', true);
    }
  }

  onMount(() => {
    void loadAll();
    const timer = setInterval(async () => {
      try {
        status = await adminApi.getStatus();
      } catch {
        /* ignore background poll failures */
      }
    }, 15_000);
    return () => clearInterval(timer);
  });

  async function saveCurrentTab() {
    if (!currentModelId) return;
    const updatedRequests = {
      ...config.requests,
      [activeTab]: {
        model_id: currentModelId,
        reasoning_level: currentReasoningLevel,
        parameters: { ...currentParams },
      },
    };
    try {
      const res = await adminApi.saveConfig({ requests: updatedRequests });
      config = res.config;
      showToast(`Saved ${activeTab} settings`);
    } catch (e: any) {
      showToast(e?.message || 'Failed to save config', true);
    }
  }

  function handleTabChange(event: CustomEvent<ConfiguredRequestType>) {
    activeTab = event.detail;
    loadTabConfig(activeTab);
  }

  async function handleSaveApiKey(event: CustomEvent<string>) {
    const nextKey = event.detail;
    try {
      const res = await adminApi.saveConfig(
        nextKey ? { apiKey: nextKey } : { clearApiKey: true },
      );
      config = res.config;
      showToast(nextKey ? 'Local API Key saved' : 'Local API Key cleared');
    } catch (e: any) {
      showToast(e?.message || 'Failed to save API Key', true);
    }
  }

  async function openLoginModal() {
    loginError = '';
    callbackUrlInput = '';
    refreshTokenInput = '';
    oauthUrl = '';
    showLoginModal = true;
    try {
      const session = await adminApi.startLogin();
      oauthUrl = session.authUrl;
    } catch (e: any) {
      loginError = e?.message || 'Failed to start OAuth login.';
    }
  }

  async function submitCallbackUrl() {
    if (!callbackUrlInput.trim()) return;
    loginBusy = true;
    loginError = '';
    try {
      const res = await adminApi.completeCallbackUrl(callbackUrlInput.trim());
      status = res.status;
      showLoginModal = false;
      showToast('Google account connected!');
    } catch (e: any) {
      loginError = e?.message || 'Failed to complete login.';
    } finally {
      loginBusy = false;
    }
  }

  async function submitRefreshToken() {
    if (!refreshTokenInput.trim()) return;
    loginBusy = true;
    loginError = '';
    try {
      const res = await adminApi.loginWithRefreshToken(refreshTokenInput.trim());
      status = res.status;
      showLoginModal = false;
      showToast('Google account connected!');
    } catch (e: any) {
      loginError = e?.message || 'Failed to authenticate with refresh token.';
    } finally {
      loginBusy = false;
    }
  }

  async function handleRefreshAll() {
    busy = true;
    try {
      status = await adminApi.refreshAll();
      showToast('Refreshed usage & models');
    } catch (e: any) {
      showToast(e?.message || 'Refresh failed', true);
    } finally {
      busy = false;
    }
  }

  async function handleRefreshToken(accountId?: string) {
    busy = true;
    try {
      const res = await adminApi.refreshToken(accountId);
      status = res.status;
      showToast('Access token refreshed');
    } catch (e: any) {
      showToast(e?.message || 'Token refresh failed', true);
    } finally {
      busy = false;
    }
  }

  async function handleLogout(accountId?: string) {
    busy = true;
    try {
      const res = await adminApi.logout(accountId);
      status = res.status;
      showToast('Account removed');
    } catch (e: any) {
      showToast(e?.message || 'Logout failed', true);
    } finally {
      busy = false;
    }
  }

  async function handleActivate(event: CustomEvent<string>) {
    busy = true;
    try {
      const res = await adminApi.activateAccount(event.detail);
      status = res.status;
    } catch (e: any) {
      showToast(e?.message || 'Failed to switch account', true);
    } finally {
      busy = false;
    }
  }

  async function handleRoutingMode(event: CustomEvent<RoutingMode>) {
    busy = true;
    try {
      const res = await adminApi.updateRouting({ mode: event.detail });
      status = res.status;
    } catch (e: any) {
      showToast(e?.message || 'Failed to update routing mode', true);
    } finally {
      busy = false;
    }
  }

  async function handleRoutingIncluded(event: CustomEvent<{ accountId: string; included: boolean }>) {
    busy = true;
    try {
      const res = await adminApi.updateRouting(event.detail);
      status = res.status;
    } catch (e: any) {
      showToast(e?.message || 'Failed to update account routing', true);
    } finally {
      busy = false;
    }
  }

  async function handleExportBackup() {
    try {
      const backup = await adminApi.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `risu-antigravity-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Backup exported');
    } catch (e: any) {
      showToast(e?.message || 'Backup export failed', true);
    }
  }

  async function handleImportFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await adminApi.importBackup(parsed);
      config = res.config;
      status = res.status;
      loadTabConfig(activeTab);
      showToast('Backup imported successfully');
    } catch (err: any) {
      showToast(err?.message || 'Invalid backup file', true);
    }
  }

  async function handleImportPaste() {
    try {
      const parsed = JSON.parse(pasteBackupText);
      const res = await adminApi.importBackup(parsed);
      config = res.config;
      status = res.status;
      loadTabConfig(activeTab);
      showPasteBackup = false;
      pasteBackupText = '';
      showToast('Backup imported successfully');
    } catch (err: any) {
      showToast(err?.message || 'Invalid backup JSON', true);
    }
  }

  $: activeCatalog = (() => {
    if (!status) return undefined;
    if (status.routing.mode === 'manual') {
      return status.activeAccountId ? status.statuses[status.activeAccountId]?.catalog : undefined;
    }
    const enabled = status.accounts.filter((a) => !status!.routing.excludedAccountIds.includes(a.id));
    return mergeCatalogs(enabled.map((a) => status!.statuses[a.id]?.catalog));
  })();
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="min-h-screen bg-[#18181b] text-zinc-100 flex flex-col"
  on:click={() => accountMenu?.close()}
>
  <!-- Top Status Bar -->
  <header class="bg-[#252528] border-b border-zinc-800 px-4 sm:px-6 py-3">
    <div class="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <div class="p-2 bg-blue-500/10 rounded-lg shrink-0">
          <img src={antigravityLogo} alt="Antigravity" class="h-6 w-6" />
        </div>
        <div>
          <div class="flex items-center gap-2">
            <h1 class="text-base sm:text-lg font-bold text-zinc-100 tracking-tight">Risu Antigravity Proxy</h1>
            {#if status}
              <span class="px-2 py-0.5 text-[10px] font-medium rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                Online · :{status.server.port} · {formatUptime(status.server.uptimeSeconds)}
              </span>
            {/if}
          </div>
          <div class="text-xs text-zinc-400 flex flex-wrap items-center gap-2 mt-0.5">
            {#if status?.activeAccount}
              <span class="text-emerald-400">● Signed in</span>
              <span>· {status.activeAccount.tierLabel}</span>
              <span>· Token: {formatExpiry(status.activeAccount.expiresInMs)}</span>
            {:else}
              <span class="text-amber-400">● Not signed in</span>
            {/if}
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        {#if status?.activeAccount}
          <button
            type="button"
            disabled={busy}
            class="px-2.5 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
            on:click={() => handleRefreshToken(status?.activeAccountId || undefined)}
          >
            Refresh Token
          </button>
          <button
            type="button"
            disabled={busy}
            class="px-2.5 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-red-900/50 text-zinc-300 hover:text-red-200 transition-colors"
            on:click={() => handleLogout(status?.activeAccountId || undefined)}
          >
            Logout
          </button>
        {:else}
          <button
            type="button"
            class="px-3 py-1.5 text-xs rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors"
            on:click={openLoginModal}
          >
            Sign in with Google
          </button>
        {/if}

        <div class="h-5 w-px bg-zinc-700/60 mx-1 hidden sm:block"></div>

        <!-- Backup / Restore -->
        <button
          type="button"
          class="px-2.5 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          on:click={handleExportBackup}
        >
          Export Backup
        </button>
        <button
          type="button"
          class="px-2.5 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          on:click={() => fileInput.click()}
        >
          Import File
        </button>
        <button
          type="button"
          class="px-2.5 py-1.5 text-xs rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors"
          on:click={() => (showPasteBackup = true)}
        >
          Paste JSON
        </button>
        <input type="file" accept=".json" class="hidden" bind:this={fileInput} on:change={handleImportFile} />

        <AccountMenu
          bind:this={accountMenu}
          {status}
          {busy}
          on:login={openLoginModal}
          on:refresh={handleRefreshAll}
          on:refreshToken={(e) => handleRefreshToken(e.detail)}
          on:activate={handleActivate}
          on:logout={(e) => handleLogout(e.detail)}
          on:routingMode={handleRoutingMode}
          on:routingIncluded={handleRoutingIncluded}
        />
      </div>
    </div>
  </header>

  <!-- Main Content -->
  <main class="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6 space-y-5">
    <RisuConnectCard
      {activeTab}
      port={status?.server.port || 6002}
      apiKey={config.apiKey || ''}
      on:saveApiKey={handleSaveApiKey}
    />

    <div class="flex flex-col md:flex-row bg-[#1e1e20] border border-zinc-800 rounded-xl overflow-hidden shadow-xl min-h-[540px]">
      <RequestTypeSidebar requestTypes={[...REQUEST_TYPES]} {activeTab} on:tabChange={handleTabChange} />
      <div class="flex-1 overflow-y-auto">
        <ModelSettings
          {models}
          catalog={activeCatalog}
          hasAccount={Boolean(status?.accounts.length)}
          bind:currentModelId
          bind:currentReasoningLevel
          bind:currentParams
          on:saveConfig={saveCurrentTab}
        />
      </div>
    </div>
  </main>

  {#if toast}
    <div
      class="fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-lg text-xs font-medium shadow-lg border {toastError
        ? 'bg-red-950/90 border-red-800 text-red-200'
        : 'bg-zinc-900/95 border-zinc-700 text-zinc-100'}"
    >
      {toast}
    </div>
  {/if}

  <!-- OAuth Login Modal -->
  {#if showLoginModal}
    <div
      class="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      on:click={() => (showLoginModal = false)}
    >
      <div
        class="bg-[#232326] border border-zinc-700 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl"
        on:click|stopPropagation
      >
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-zinc-100">Connect Google Account</h2>
          <button type="button" class="text-zinc-400 hover:text-white" on:click={() => (showLoginModal = false)}>✕</button>
        </div>

        <div class="flex gap-2 border-b border-zinc-800 pb-2">
          <button
            type="button"
            class="px-3 py-1 text-xs rounded-lg {loginTab === 'oauth' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:bg-zinc-800'}"
            on:click={() => (loginTab = 'oauth')}
          >
            Google OAuth
          </button>
          <button
            type="button"
            class="px-3 py-1 text-xs rounded-lg {loginTab === 'token' ? 'bg-blue-600 text-white' : 'text-zinc-400 hover:bg-zinc-800'}"
            on:click={() => (loginTab = 'token')}
          >
            Refresh Token
          </button>
        </div>

        {#if loginError}
          <div class="p-2.5 rounded-lg bg-red-950/60 border border-red-800 text-xs text-red-200">{loginError}</div>
        {/if}

        {#if loginTab === 'oauth'}
          <div class="space-y-3 text-xs text-zinc-300">
            <p>1. Open the Google sign-in link below in your browser. If you are on this device, the redirect will complete automatically.</p>
            {#if oauthUrl}
              <a
                href={oauthUrl}
                target="_blank"
                rel="noopener noreferrer"
                class="block w-full text-center py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Open Google Sign-in
              </a>
              <div class="p-2 bg-zinc-950 border border-zinc-800 rounded font-mono text-[10px] text-zinc-400 break-all select-all max-h-24 overflow-y-auto">
                {oauthUrl}
              </div>
            {:else}
              <p class="text-zinc-400">Generating OAuth URL…</p>
            {/if}
            <p class="pt-1 text-zinc-400">2. If the browser did not auto-redirect back here, paste the full redirected URL below:</p>
            <div class="flex gap-2">
              <input
                type="text"
                bind:value={callbackUrlInput}
                placeholder="http://localhost:6002/oauth2callback?state=...&code=..."
                class="flex-1 px-3 py-1.5 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white"
              />
              <button
                type="button"
                disabled={loginBusy || !callbackUrlInput.trim()}
                class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-medium"
                on:click={submitCallbackUrl}
              >
                Connect
              </button>
            </div>
          </div>
        {:else}
          <div class="space-y-3 text-xs text-zinc-300">
            <p>Paste a Google OAuth Refresh Token directly:</p>
            <textarea
              rows="3"
              bind:value={refreshTokenInput}
              placeholder="1//0..."
              class="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white font-mono"
            ></textarea>
            <button
              type="button"
              disabled={loginBusy || !refreshTokenInput.trim()}
              class="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium"
              on:click={submitRefreshToken}
            >
              Authenticate
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  <!-- Paste Backup Modal -->
  {#if showPasteBackup}
    <div
      class="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4"
      on:click={() => (showPasteBackup = false)}
    >
      <div
        class="bg-[#232326] border border-zinc-700 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl"
        on:click|stopPropagation
      >
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-zinc-100">Paste Backup JSON</h2>
          <button type="button" class="text-zinc-400 hover:text-white" on:click={() => (showPasteBackup = false)}>✕</button>
        </div>
        <textarea
          rows="8"
          bind:value={pasteBackupText}
          placeholder="Paste exported JSON backup here..."
          class="w-full px-3 py-2 bg-zinc-900 border border-zinc-700 rounded-lg text-xs text-white font-mono"
        ></textarea>
        <div class="flex justify-end gap-2">
          <button type="button" class="px-3 py-1.5 text-xs rounded-lg bg-zinc-800 text-zinc-300" on:click={() => (showPasteBackup = false)}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!pasteBackupText.trim()}
            class="px-3 py-1.5 text-xs rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium"
            on:click={handleImportPaste}
          >
            Restore
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>
