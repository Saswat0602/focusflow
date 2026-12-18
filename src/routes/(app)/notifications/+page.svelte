<script lang="ts">
	import { onMount } from 'svelte';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { resolve } from '$app/paths';
	import {
		Bell,
		CheckCheck,
		Clock,
		ExternalLink,
		Mail,
		RefreshCw,
		Trash2,
		Volume2
	} from '@lucide/svelte';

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
</script>

<div class="mx-auto max-w-3xl space-y-6 pb-8 sm:pb-6">
	<PageHeader>
		{#snippet subtitle()}
			<span>Web Push, Gmail SMTP delivery history, and alert controls.</span>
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

	<!-- Flat Hairline-Divided Alert Status Strip (No Card Clutter) -->
	<div class="hairline-t hairline-b hairline-divide">
		<div class="flex flex-col justify-between gap-2.5 py-3.5 sm:flex-row sm:items-center">
			<div class="flex items-center gap-2.5">
				<Bell class="h-4 w-4 shrink-0" style="color: var(--text-muted);" />
				<div class="min-w-0">
					<span class="text-[13.5px] font-medium">Browser Web Push</span>
					<span class="mx-1.5 text-[12px]" style="color: var(--text-muted);">·</span>
					<span class="text-[12.5px]" style="color: var(--text-secondary);">
						{#if notifications.iosNeedsInstall}
							Install to Home Screen on iOS to enable
						{:else if notifications.pushStatus === 'granted' && notifications.devices.length > 0 && notifications.currentDeviceSynced}
							Active on {notifications.devices.length} device{notifications.devices.length === 1
								? ''
								: 's'}
						{:else if notifications.pushStatus === 'granted'}
							{notifications.syncingPush
								? 'Syncing this device...'
								: notifications.devices.length === 0
									? 'Permission granted · Tap Sync Device to register'
									: 'This device may need push sync'}
						{:else if notifications.pushStatus === 'denied'}
							Blocked in browser permissions
						{:else if notifications.pushStatus === 'unsupported'}
							Unsupported in this browser
						{:else}
							Not enabled on this browser
						{/if}
					</span>
				</div>
			</div>

			{#if notifications.pushStatus !== 'granted' || !notifications.currentDeviceSynced || notifications.devices.length === 0}
				<button
					type="button"
					disabled={notifications.syncingPush ||
						notifications.pushStatus === 'denied' ||
						notifications.pushStatus === 'unsupported'}
					onclick={handleEnablePush}
					class="self-start rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-50 sm:self-center"
				>
					{notifications.syncingPush
						? 'Syncing...'
						: notifications.pushStatus === 'denied'
							? 'Blocked'
							: notifications.pushStatus === 'granted'
								? 'Sync Device'
								: 'Enable Push'}
				</button>
			{/if}
		</div>

		<div class="flex flex-wrap items-center justify-between gap-3 py-3.5">
			<div class="flex min-w-0 items-center gap-2.5">
				<Mail class="h-4 w-4 shrink-0" style="color: var(--text-muted);" />
				<div class="min-w-0 truncate text-[13px]" style="color: var(--text-secondary);">
					<span class="font-medium" style="color: var(--text-primary);">Email &amp; Chime</span>
					<span class="mx-1.5" style="color: var(--text-muted);">·</span>
					<span>{preferences.notificationEmail || 'Not configured'}</span>
				</div>
			</div>

			<div class="flex items-center gap-3">
				<button
					type="button"
					role="switch"
					aria-checked={preferences.soundEnabled}
					onclick={toggleSound}
					class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
					style="border-color: var(--border); color: var(--text-secondary);"
				>
					<Volume2 class="h-3.5 w-3.5" />
					<span>{preferences.soundEnabled ? 'Chime On' : 'Chime Muted'}</span>
				</button>
				<a
					href={resolve('/(app)/settings')}
					class="text-[12.5px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
				>
					Configure
				</a>
			</div>
		</div>

		{#if notifications.scheduler}
			<div class="flex flex-col justify-between gap-1 py-3 sm:flex-row sm:items-center">
				<div class="flex items-center gap-2.5">
					<Clock class="h-4 w-4 shrink-0" style="color: var(--text-muted);" />
					<div class="min-w-0 text-[12.5px]" style="color: var(--text-secondary);">
						<span class="font-medium" style="color: var(--text-primary);">
							Closed-Tab Scheduler
						</span>
						<span class="mx-1.5" style="color: var(--text-muted);">·</span>
						{#if notifications.scheduler.active}
							<span class="text-emerald-500 dark:text-emerald-400">
								Active (fires Email &amp; Push when app is closed)
							</span>
						{:else}
							<span class="text-amber-500 dark:text-amber-400">
								Vercel Hobby runs 1x/day — add QSTASH_TOKEN or ping /api/cron/reminders every 1m
							</span>
						{/if}
					</div>
				</div>
			</div>
		{/if}
	</div>

	<!-- Clean Underline Filter Tabs -->
	<div class="hairline-b flex items-center justify-between gap-3">
		<div class="flex gap-1">
			{#each [['all', 'All'], ['push', 'Web Push'], ['email', 'Email'], ['failed', 'Failed']] as const as [key, label] (key)}
				<button
					type="button"
					onclick={() => (filter = key)}
					class="border-b-2 px-3 py-2 text-[12.5px] font-medium transition-colors duration-150 {filter ===
					key
						? 'border-indigo-500 text-indigo-500 dark:text-indigo-400'
						: 'border-transparent'}"
					style={filter === key ? '' : 'color: var(--text-muted);'}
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

	<!-- Clean Flat Delivery History -->
	{#if filteredLogs.length === 0}
		<div class="py-12 text-center">
			<p class="text-[13.5px] font-medium">No notifications recorded</p>
			<p class="mt-1 text-[12.5px]" style="color: var(--text-muted);">
				Scheduled reminders and Test 5s Alert deliveries will appear here cleanly without adding any
				test tasks.
			</p>
		</div>
	{:else}
		<div class="hairline-divide" data-log-feed>
			{#each filteredLogs as log (log.id)}
				<div
					class="flex flex-col justify-between gap-1.5 py-3.5 sm:flex-row sm:items-center sm:gap-4"
				>
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-baseline gap-2">
							<span class="truncate text-[13.5px] font-medium">{log.taskTitle}</span>
							{#if log.taskId === 'test-alert'}
								<span class="text-[11.5px]" style="color: var(--text-muted);">· Test</span>
							{/if}
						</div>

						{#if log.webPushStatus === 'failed' || log.emailStatus === 'failed' || log.errorSummary}
							<p class="mt-1 text-[12px] text-rose-500 dark:text-rose-400">
								{log.errorSummary ||
									[
										log.webPushStatus === 'failed' ? 'Push failed' : '',
										log.emailStatus === 'failed' ? 'Email failed' : ''
									]
										.filter(Boolean)
										.join(' · ')}
							</p>
						{/if}
					</div>

					<div class="flex shrink-0 items-center gap-3">
						<span class="text-[12px] tabular-nums" style="color: var(--text-muted);">
							{formatZonedDateTime(log.createdAt, preferences.timezone)}
						</span>
						{#if log.taskId !== 'test-alert'}
							<a
								href={resolve('/(app)/today')}
								class="inline-flex items-center gap-1 text-[12px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
							>
								<span>View</span>
								<ExternalLink class="h-3 w-3" />
							</a>
						{/if}
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
