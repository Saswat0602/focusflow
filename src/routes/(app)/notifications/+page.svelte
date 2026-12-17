<script lang="ts">
	import { onMount } from 'svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { resolve } from '$app/paths';
	import { Bell, CheckCheck, ExternalLink, Mail, RefreshCw, Trash2, Volume2 } from '@lucide/svelte';

	const { notifications, preferences } = getFocusFlowContext();

	let filter = $state<'all' | 'push' | 'email' | 'failed'>('all');

	onMount(() => {
		void notifications.markAllRead();
	});

	const filteredLogs = $derived.by(() => {
		if (filter === 'push') {
			return notifications.logs.filter((l) => l.webPushStatus !== 'skipped');
		}
		if (filter === 'email') {
			return notifications.logs.filter((l) => l.emailStatus !== 'skipped');
		}
		if (filter === 'failed') {
			return notifications.logs.filter(
				(l) => l.webPushStatus === 'failed' || l.emailStatus === 'failed' || Boolean(l.errorSummary)
			);
		}
		return notifications.logs;
	});

	async function toggleSound() {
		const next = !preferences.soundEnabled;
		preferences.soundEnabled = next;
		await fetch('/api/preferences', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ soundEnabled: next })
		}).catch(() => undefined);
	}

	function handleTestAlert() {
		void notifications.triggerTest5sAlert();
	}

	function handleEnablePush() {
		void notifications.enablePush();
	}

	function handleRefreshLogs() {
		void notifications.refreshLogs();
	}

	function handleClearLogs() {
		void notifications.clearLogs();
	}

	function statusPillClass(state: string): string {
		if (state === 'sent') return 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400';
		if (state === 'failed') return 'bg-rose-500/15 text-rose-500 dark:text-rose-400';
		return 'bg-black/5 text-gray-500 dark:bg-white/5 dark:text-gray-400';
	}
</script>

<PageHeader sectionLabel="Notifications">
	{#snippet subtitle()}
		<span>
			Web Push, Gmail SMTP delivery logs, and real-time alert controls ({notifications.logs.length}
			recorded).
		</span>
	{/snippet}

	{#snippet actions()}
		<button
			type="button"
			disabled={notifications.isTesting}
			onclick={handleTestAlert}
			class="rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white tabular-nums transition-colors hover:bg-indigo-500 disabled:opacity-60"
		>
			{notifications.testCountdown > 0
				? `Firing in ${notifications.testCountdown}s...`
				: notifications.testDispatching
					? 'Sending...'
					: notifications.testStarting
						? 'Preparing...'
						: 'Test 5s Alert'}
		</button>
		<button
			type="button"
			onclick={handleRefreshLogs}
			class="surface-card inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium transition-colors hover:border-indigo-500/40"
			style="color: var(--text-secondary);"
		>
			<RefreshCw class="h-3.5 w-3.5" />
			<span>Refresh</span>
		</button>
		{#if notifications.logs.length > 0}
			<button
				type="button"
				onclick={handleClearLogs}
				class="surface-card inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] font-medium text-rose-500 transition-colors hover:border-rose-500/40 dark:text-rose-400"
			>
				<Trash2 class="h-3.5 w-3.5" />
				<span>Clear</span>
			</button>
		{/if}
	{/snippet}
</PageHeader>

<div class="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
	<!-- Web Push Device Card -->
	<div class="surface-card flex flex-col justify-between gap-3 rounded-xl p-4 sm:p-5">
		<div class="flex items-start justify-between gap-3">
			<div class="flex items-start gap-3">
				<span
					class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-500 dark:text-indigo-400"
				>
					<Bell class="h-4 w-4" />
				</span>
				<div>
					<div class="text-[13.5px] font-semibold">Browser Web Push</div>
					<p class="mt-0.5 text-[12px]" style="color: var(--text-secondary);">
						{#if notifications.iosNeedsInstall}
							On iOS, tap Share → Add to Home Screen first to enable background push.
						{:else if notifications.pushStatus === 'granted'}
							Active on {notifications.devices.length} registered device{notifications.devices
								.length === 1
								? ''
								: 's'}.
						{:else if notifications.pushStatus === 'denied'}
							Notifications are blocked in your browser site permissions.
						{:else if notifications.pushStatus === 'unsupported'}
							Web Push is not supported in this browser environment.
						{:else}
							Enable push notifications to receive alerts even when closed.
						{/if}
					</p>
				</div>
			</div>

			<button
				type="button"
				disabled={notifications.pushStatus === 'granted' ||
					notifications.pushStatus === 'denied' ||
					notifications.pushStatus === 'unsupported'}
				onclick={handleEnablePush}
				class="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors {notifications.pushStatus ===
				'granted'
					? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400'
					: notifications.pushStatus === 'denied'
						? 'bg-rose-500/15 text-rose-500 dark:text-rose-400'
						: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50'}"
			>
				{notifications.pushStatus === 'granted'
					? 'Active'
					: notifications.pushStatus === 'denied'
						? 'Blocked'
						: 'Enable'}
			</button>
		</div>
	</div>

	<!-- Email & Chime Card -->
	<div class="surface-card flex flex-col justify-between gap-3 rounded-xl p-4 sm:p-5">
		<div class="flex items-start justify-between gap-3">
			<div class="flex min-w-0 items-start gap-3">
				<span
					class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-500 dark:text-indigo-400"
				>
					<Mail class="h-4 w-4" />
				</span>
				<div class="min-w-0">
					<div class="text-[13.5px] font-semibold">Email &amp; Alert Chime</div>
					<p class="mt-0.5 truncate text-[12px]" style="color: var(--text-secondary);">
						{preferences.notificationEmail || 'No email configured'}
					</p>
				</div>
			</div>

			<a
				href={resolve('/(app)/settings')}
				class="shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-indigo-500 hover:bg-indigo-500/10 dark:text-indigo-400"
			>
				Configure
			</a>
		</div>

		<div class="hairline-t flex items-center justify-between pt-2.5">
			<span
				class="inline-flex items-center gap-1.5 text-[12px]"
				style="color: var(--text-secondary);"
			>
				<Volume2 class="h-3.5 w-3.5" />
				<span>In-App Alert Chime</span>
			</span>
			<button
				type="button"
				role="switch"
				aria-checked={preferences.soundEnabled}
				onclick={toggleSound}
				class="rounded-full px-3 py-1 text-[11.5px] font-medium transition-colors {preferences.soundEnabled
					? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400'
					: 'bg-black/5 dark:bg-white/10'}"
				style={preferences.soundEnabled ? '' : 'color: var(--text-muted);'}
			>
				{preferences.soundEnabled ? 'Sound On' : 'Muted'}
			</button>
		</div>
	</div>
</div>

<!-- Filter Tabs -->
<div class="mb-4 flex items-center justify-between gap-3">
	<div class="flex gap-1 rounded-lg p-1" style="background-color: var(--bg-subtle);">
		{#each [['all', 'All'], ['push', 'Web Push'], ['email', 'Email'], ['failed', 'Failed']] as const as [key, label] (key)}
			<button
				type="button"
				onclick={() => (filter = key)}
				class="rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors duration-150 {filter ===
				key
					? 'surface-card text-indigo-500 dark:text-indigo-400'
					: 'border-transparent'}"
				style={filter === key ? '' : 'color: var(--text-secondary);'}
			>
				{label}
			</button>
		{/each}
	</div>

	<span
		class="hidden items-center gap-1 text-[12px] sm:inline-flex"
		style="color: var(--text-muted);"
	>
		<CheckCheck class="h-3.5 w-3.5" />
		<span>All caught up</span>
	</span>
</div>

<!-- Logs Feed -->
<div class="surface-card rounded-xl p-4 sm:p-5">
	{#if filteredLogs.length === 0}
		<div class="py-10 text-center">
			<p class="text-[13.5px] font-medium">No notifications recorded</p>
			<p class="mt-1 text-[12.5px]" style="color: var(--text-muted);">
				Scheduled reminders and Test 5s Alert deliveries will appear here cleanly without adding any
				test tasks.
			</p>
		</div>
	{:else}
		<div class="divide-y" style="border-color: var(--border-subtle);">
			{#each filteredLogs as log (log.id)}
				<div
					class="flex flex-col justify-between gap-2 py-3.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center"
				>
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-2">
							<span class="truncate text-[13.5px] font-medium">{log.taskTitle}</span>
							{#if log.taskId === 'test-alert'}
								<span
									class="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
									style="background-color: var(--accent-soft); color: var(--accent);"
								>
									Test Alert
								</span>
							{/if}
						</div>

						<div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
							<span class="rounded-md px-2 py-0.5 font-medium {statusPillClass(log.webPushStatus)}">
								Push: {log.webPushStatus}
							</span>
							<span class="rounded-md px-2 py-0.5 font-medium {statusPillClass(log.emailStatus)}">
								Email: {log.emailStatus}{log.recipientEmail ? ` (${log.recipientEmail})` : ''}
							</span>
							<span class="tabular-nums" style="color: var(--text-muted);">
								{formatZonedDateTime(log.createdAt, preferences.timezone)}
							</span>
						</div>

						{#if log.errorSummary}
							<p class="mt-1 text-[11.5px] text-rose-500 dark:text-rose-400">
								{log.errorSummary}
							</p>
						{/if}
					</div>

					{#if log.taskId !== 'test-alert'}
						<a
							href={resolve('/(app)/today')}
							class="inline-flex shrink-0 items-center gap-1 self-start rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-indigo-500 hover:bg-indigo-500/10 sm:self-center dark:text-indigo-400"
						>
							<span>View Tasks</span>
							<ExternalLink class="h-3 w-3" />
						</a>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>
