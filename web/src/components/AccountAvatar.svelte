<script lang="ts">
  export let name = '';
  export let email = '';
  export let picture = '';
  let failed = false;

  $: if (picture) failed = false;
  $: initial = (name || email || '?').trim().charAt(0).toUpperCase() || '?';
</script>

{#if picture && !failed}
  <img
    src={picture}
    alt={name || email}
    class="h-7 w-7 rounded-full object-cover border border-white/10 shrink-0"
    on:error={() => (failed = true)}
  />
{:else}
  <div
    class="h-7 w-7 rounded-full bg-blue-500/20 border border-blue-400/30 text-blue-300 text-xs font-semibold flex items-center justify-center shrink-0"
  >
    {initial}
  </div>
{/if}
