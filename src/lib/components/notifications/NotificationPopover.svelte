<script lang="ts">
	import { attachModalBackHandler } from '#lib/client/modal-history.ts';
	import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { resolve } from '$app/paths';
	import { Bell, Mail, X } from '@lucide/svelte';

	const { notifications, preferences, tasks } = getFocusFlowContext();

	$effect(() => {
		if (!notifications.popoverOpen) return;
		return attachModalBackHandler(() => notifications.closePopover());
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
</script>

{#if notifications.popoverOpen}
	<div
		class="fixed inset-0 z-50 flex items-start justify-end p-4 sm:p-6"
		role="dialog"
		aria-modal="true"
		aria-labelledby="notif-popover-title"
	>
		<button
			type="button"
			onclick={() => notifications.closePopover()}
			class="absolute inset-0 bg-black/35 backdrop-blur-[1px]"
			aria-label="Close notifications"
		></button>

		<div
			class="surface-card relative mt-10 flex max-h-[82vh] w-full max-w-[390px] flex-col overflow-hidden rounded-xl shadow-2xl sm:mt-12"
		>
			<div class="hairline-b flex items-center justify-between px-4 py-3.5">
				<div class="flex items-center gap-2">
					<Bell class="h-4 w-4 text-indigo-400" />
					<h3 id="notif-popover-title" class="text-[13.5px] font-semibold">
						Notifications &amp; Email
					</h3>
				</div>
				<button
					type="button"
					onclick={() => notifications.closePopover()}
					class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Close"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<div class="space-y-4 overflow-y-auto p-4">
				<!-- Web Push Status -->
				<div
					class="flex items-center justify-between gap-2 rounded-lg p-3"
					style="background-color: var(--bg-subtle);"
				>
					<div class="flex items-center gap-2.5">
						<span
							class="h-2 w-2 rounded-full {notifications.pushStatus === 'granted'
								? 'bg-emerald-500'
								: notifications.pushStatus === 'denied'
									? 'bg-rose-500'
									: 'bg-amber-500'}"
						></span>
						<div>
							<div class="text-[12.5px] font-medium">Web Push Alerts</div>
							<div class="text-[11.5px]" style="color: var(--text-muted);">
								{#if notifications.iosNeedsInstall}
									Add to Home Screen on iOS first
								{:else if notifications.pushStatus === 'granted'}
									Active ({notifications.devices.length} device{notifications.devices.length === 1
										? ''
										: 's'})
								{:else if notifications.pushStatus === 'denied'}
									Blocked in browser settings
								{:else if notifications.pushStatus === 'unsupported'}
									Unsupported on this browser
								{:else}
									Click Enable for background alerts
								{/if}
							</div>
						</div>
					</div>

					<button
						type="button"
						disabled={notifications.pushStatus === 'granted' ||
							notifications.pushStatus === 'denied' ||
							notifications.pushStatus === 'unsupported'}
						onclick={() => notifications.enablePush()}
						class="rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors {notifications.pushStatus ===
						'granted'
							? 'bg-emerald-500/15 text-emerald-400'
							: notifications.pushStatus === 'denied'
								? 'bg-rose-500/15 text-rose-400'
								: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50'}"
					>
						{notifications.pushStatus === 'granted'
							? 'Active'
							: notifications.pushStatus === 'denied'
								? 'Blocked'
								: 'Enable'}
					</button>
				</div>

				<!-- Email & Sound Settings -->
				<div class="space-y-3">
					<div class="flex items-center justify-between">
						<div class="min-w-0">
							<div class="text-[12.5px] font-medium">Reminder Email</div>
							<div class="truncate text-[11.5px]" style="color: var(--text-muted);">
								{preferences.notificationEmail}
							</div>
						</div>
						<a
							href={resolve('/(app)/settings')}
							onclick={() => notifications.closePopover()}
							class="shrink-0 text-[12px] font-medium text-indigo-400 hover:underline"
						>
							Configure
						</a>
					</div>

					<div class="flex items-center justify-between">
						<div>
							<div class="text-[12.5px] font-medium">Alert Chime</div>
							<div class="text-[11.5px]" style="color: var(--text-muted);">
								Play subtle 2-tone audio on live alert
							</div>
						</div>
						<label class="inline-flex items-center">
							<input
								type="checkbox"
								checked={preferences.soundEnabled}
								onchange={toggleSound}
								class="sr-only"
							/>
							<span class="toggle-track"></span>
						</label>
					</div>

					<button
						type="button"
						disabled={notifications.isTesting}
						onclick={() => notifications.triggerTest5sAlert()}
						class="w-full rounded-lg border py-2 text-[12.5px] font-medium tabular-nums transition-colors hover:border-indigo-500/50 disabled:opacity-60"
						style="background-color: var(--bg-subtle); border-color: var(--border);"
					>
						{notifications.testCountdown > 0
							? `Firing Test Alert in ${notifications.testCountdown}s...`
							: notifications.testDispatching
								? 'Sending Test Alert...'
								: notifications.testStarting
									? 'Preparing Push...'
									: 'Send 5s Test Alert (Push + Email)'}
					</button>
				</div>

				<!-- Alert History -->
				<div class="hairline-t pt-3">
					<div class="mb-2 flex items-center justify-between">
						<span
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Recent Alerts
						</span>
						{#if notifications.logs.length > 0}
							<button
								type="button"
								onclick={() => notifications.clearLogs()}
								class="text-[11.5px] font-medium hover:underline"
								style="color: var(--text-secondary);"
							>
								Clear
							</button>
						{/if}
					</div>

					{#if notifications.logs.length === 0}
						<div class="py-4 text-center text-[12.5px]" style="color: var(--text-muted);">
							No alerts dispatched yet.
						</div>
					{:else}
						<div class="space-y-2">
							{#each notifications.logs as log (log.id)}
								<button
									type="button"
									onclick={() => {
										notifications.closePopover();
										tasks.openInspector(log.taskId);
									}}
									class="w-full rounded-lg p-2.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/5"
									style="background-color: var(--bg-subtle);"
								>
									<div class="mb-0.5 flex items-center justify-between gap-2 text-[11px]">
										<span class="flex items-center gap-1.5 font-medium text-indigo-400">
											{#if log.webPushStatus === 'sent'}
												<span class="inline-flex items-center gap-1">
													<Bell class="h-3 w-3" /> Push ({log.webPushDeliveredCount})
												</span>
											{/if}
											{#if log.emailStatus === 'sent'}
												<span class="inline-flex items-center gap-1 text-emerald-400">
													<Mail class="h-3 w-3" /> Email
												</span>
											{/if}
											{#if log.webPushStatus === 'failed' || log.emailStatus === 'failed'}
												<span class="text-rose-400">Retry/Error</span>
											{/if}
										</span>
										<span class="tabular-nums" style="color: var(--text-muted);">
											{formatZonedDateTime(log.createdAt, preferences.timezone)}
										</span>
									</div>
									<div class="truncate text-[12.5px] font-medium">{log.taskTitle}</div>
									{#if log.recipientEmail && log.emailStatus === 'sent'}
										<div class="truncate text-[11px]" style="color: var(--text-muted);">
											Sent to {log.recipientEmail}
										</div>
									{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			</div>
		</div>
	</div>
{/if}
