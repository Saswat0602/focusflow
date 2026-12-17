<script lang="ts">
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { AlertTriangle, CloudOff, RefreshCw } from '@lucide/svelte';

	const { tasks } = getFocusFlowContext();

	function handleAcceptServer(taskId: string) {
		void tasks.resolveConflictAcceptServer(taskId);
	}

	function handleKeepMine(taskId: string) {
		void tasks.resolveConflictKeepMine(taskId);
	}

	function handleRetrySync() {
		void tasks.flushOfflineQueue();
	}
</script>

{#if tasks.dbUnavailable || !tasks.isOnline || tasks.pendingOfflineCount > 0 || tasks.conflicts.length > 0}
	<div class="mx-auto mt-4 w-full max-w-[1120px] space-y-2.5 px-4 sm:px-6 md:px-8">
		{#if tasks.dbUnavailable}
			<div
				class="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-400"
				role="status"
			>
				<AlertTriangle class="h-4 w-4 shrink-0" />
				<span>
					Database connection could not be reached. Showing locally cached tasks; ensure MongoDB
					Atlas Network Access allows this IP.
				</span>
			</div>
		{/if}

		{#if !tasks.isOnline || tasks.pendingOfflineCount > 0}
			<div
				class="surface-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-[12.5px]"
				role="status"
			>
				<div class="flex items-center gap-2">
					<CloudOff
						class="h-4 w-4 shrink-0 {!tasks.isOnline ? 'text-amber-400' : 'text-indigo-400'}"
					/>
					<span style="color: var(--text-secondary);">
						{#if !tasks.isOnline}
							You are offline. Changes are saved locally and will sync automatically.
						{:else if tasks.syncStatus === 'syncing'}
							Syncing {tasks.pendingOfflineCount} queued change{tasks.pendingOfflineCount === 1
								? ''
								: 's'}…
						{:else}
							{tasks.pendingOfflineCount} offline change{tasks.pendingOfflineCount === 1 ? '' : 's'} waiting
							to sync.
						{/if}
					</span>
				</div>
				{#if tasks.isOnline && tasks.pendingOfflineCount > 0 && tasks.syncStatus !== 'syncing'}
					<button
						type="button"
						onclick={handleRetrySync}
						class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium text-indigo-400 hover:bg-indigo-500/10"
					>
						<RefreshCw class="h-3.5 w-3.5" />
						<span>Sync Now</span>
					</button>
				{/if}
			</div>
		{/if}

		{#each tasks.conflicts as item (item.taskId)}
			<div
				class="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl border-amber-500/40 px-4 py-3"
				role="alert"
			>
				<div class="text-[12.5px]">
					<strong class="font-semibold">Sync Conflict:</strong>
					<span style="color: var(--text-secondary);">
						"{item.serverTask.title}" was updated on another device ({item.reason}).
					</span>
				</div>
				<div class="flex items-center gap-2">
					<button
						type="button"
						onclick={() => handleAcceptServer(item.taskId)}
						class="rounded-lg px-3 py-1.5 text-[12px] font-medium"
						style="background-color: var(--bg-subtle);"
					>
						Use Server
					</button>
					<button
						type="button"
						onclick={() => handleKeepMine(item.taskId)}
						class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-500"
					>
						Keep Mine
					</button>
				</div>
			</div>
		{/each}
	</div>
{/if}
