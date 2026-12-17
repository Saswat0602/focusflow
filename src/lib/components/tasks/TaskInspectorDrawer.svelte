<script lang="ts">
	import { untrack } from 'svelte';
	import { attachModalBackHandler } from '#lib/client/modal-history.ts';
	import {
		TASK_HORIZONS,
		TASK_PRIORITIES,
		TASK_REPEATS,
		TASK_STATUSES,
		type ReminderInput,
		type TaskHorizon,
		type TaskPriority,
		type TaskRepeat,
		type TaskStatus
	} from '#lib/domain/task.ts';
	import { isoToLocalParts, localPartsToIso } from '#lib/domain/local-datetime.ts';
	import {
		computeElapsedSeconds,
		formatLocalDateKey,
		formatStopwatch
	} from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { Trash2, X } from '@lucide/svelte';
	import TaskCountdownBadge from './TaskCountdownBadge.svelte';

	const { clock, preferences, tasks } = getFocusFlowContext();

	let title = $state('');
	let description = $state('');
	let status = $state<TaskStatus>('not_started');
	let priority = $state<TaskPriority>('medium');
	let horizon = $state<TaskHorizon>('today');
	let scheduledDate = $state('');
	let scheduledTime = $state('');
	let deadlineDate = $state('');
	let deadlineTime = $state('');
	let estimatedMinutes = $state('');
	let repeat = $state<TaskRepeat>('none');
	let reminderMode = $state<'none' | '0' | '15' | '30' | '60' | 'custom'>('15');
	let customReminderDate = $state('');
	let customReminderTime = $state('');
	let webPush = $state(true);
	let email = $state(true);
	let isSaving = $state(false);

	const inspected = $derived(tasks.inspectedTask);
	const isOpen = $derived(tasks.inspectorOpen);

	$effect(() => {
		if (!isOpen) return;
		return attachModalBackHandler(() => tasks.closeInspector());
	});
	const previewDeadlineIso = $derived(
		deadlineDate ? localPartsToIso(deadlineDate, deadlineTime, preferences.timezone, 23, 59) : null
	);
	const liveElapsed = $derived(inspected ? computeElapsedSeconds(inspected, clock.nowMs) : 0);

	// Re-sync form fields whenever inspector opens or target task switches
	$effect(() => {
		if (!isOpen) return;
		const t = inspected;
		untrack(() => {
			if (t) {
				title = t.title;
				description = t.description;
				status = t.status;
				priority = t.priority;
				horizon = t.horizon;
				const sched = isoToLocalParts(t.scheduledAt, preferences.timezone);
				scheduledDate = sched.date;
				scheduledTime = sched.time;
				const dead = isoToLocalParts(t.deadlineAt, preferences.timezone);
				deadlineDate = dead.date;
				deadlineTime = dead.time;
				estimatedMinutes = t.estimatedMinutes ? String(t.estimatedMinutes) : '';
				repeat = t.repeat;
				webPush = t.channels.webPush;
				email = t.channels.email;

				const activeRem = t.reminders.find((r) => r.status !== 'cancelled') ?? t.reminders[0];
				if (!activeRem) {
					reminderMode = 'none';
					customReminderDate = dead.date;
					customReminderTime = dead.time;
				} else if (
					activeRem.offsetMinutes !== null &&
					['0', '15', '30', '60'].includes(String(activeRem.offsetMinutes))
				) {
					reminderMode = String(activeRem.offsetMinutes) as '0' | '15' | '30' | '60';
					customReminderDate = dead.date;
					customReminderTime = dead.time;
				} else {
					reminderMode = 'custom';
					const remParts = isoToLocalParts(activeRem.triggerAt, preferences.timezone);
					customReminderDate = remParts.date;
					customReminderTime = remParts.time;
				}
			} else {
				const todayStr =
					tasks.inspectorDefaultDate || formatLocalDateKey(Date.now(), preferences.timezone);
				title = tasks.inspectorDefaultTitle || '';
				description = '';
				status = 'not_started';
				priority = 'medium';
				horizon = tasks.inspectorDefaultHorizon;
				scheduledDate = '';
				scheduledTime = '';
				deadlineDate = todayStr;
				deadlineTime = '';
				estimatedMinutes = '';
				repeat = 'none';
				reminderMode = '15';
				customReminderDate = todayStr;
				customReminderTime = '';
				webPush = preferences.defaultChannels.webPush;
				email = preferences.defaultChannels.email;
			}
		});
	});

	function buildRemindersPayload(deadlineAt: string | null): ReminderInput[] {
		if (!webPush && !email) return [];
		if (reminderMode === 'none') return [];
		if (reminderMode === 'custom') {
			const customIso = customReminderDate
				? localPartsToIso(customReminderDate, customReminderTime, preferences.timezone, 9, 0)
				: null;
			return customIso ? [{ triggerAt: customIso, channels: { webPush, email } }] : [];
		}
		if (!deadlineAt) return [];
		return [
			{
				offsetMinutes: Number.parseInt(reminderMode, 10),
				channels: { webPush, email }
			}
		];
	}

	async function handleSave(e: SubmitEvent) {
		e.preventDefault();
		const cleanTitle = title.trim();
		if (!cleanTitle || isSaving) return;

		isSaving = true;
		try {
			const scheduledAt = scheduledDate
				? localPartsToIso(scheduledDate, scheduledTime, preferences.timezone, 9, 0)
				: null;
			const deadlineAt = deadlineDate
				? localPartsToIso(deadlineDate, deadlineTime, preferences.timezone, 23, 59)
				: null;
			const parsedEst = Number.parseInt(estimatedMinutes, 10);
			const est = Number.isFinite(parsedEst) && parsedEst > 0 ? parsedEst : null;
			const reminders = buildRemindersPayload(deadlineAt);

			if (inspected) {
				const res = await tasks.updateTask(inspected.id, {
					title: cleanTitle,
					description: description.trim(),
					status,
					priority,
					horizon,
					scheduledAt,
					deadlineAt,
					estimatedMinutes: est,
					repeat,
					channels: { webPush, email },
					reminders
				});
				if (res) tasks.closeInspector();
			} else {
				const res = await tasks.createTask({
					id: crypto.randomUUID(),
					title: cleanTitle,
					description: description.trim(),
					status,
					priority,
					horizon,
					scheduledAt,
					deadlineAt,
					estimatedMinutes: est,
					repeat,
					channels: { webPush, email },
					reminders,
					idempotencyKey: crypto.randomUUID()
				});
				if (res) tasks.closeInspector();
			}
		} finally {
			isSaving = false;
		}
	}

	async function handleDelete() {
		if (!inspected) return;
		await tasks.deleteTask(inspected.id);
	}
</script>

{#if isOpen}
	<div
		class="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
		role="dialog"
		aria-modal="true"
		aria-labelledby="inspector-title"
	>
		<button
			type="button"
			onclick={() => tasks.closeInspector()}
			class="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
			aria-label="Close task modal"
		></button>

		<form
			onsubmit={handleSave}
			class="pb-safe relative flex max-h-[92dvh] w-full max-w-[540px] flex-col rounded-t-2xl border shadow-2xl sm:rounded-2xl"
			style="background-color: var(--bg-card); border-color: var(--border);"
		>
			<div class="hairline-b flex items-center justify-between px-4 py-3.5 sm:px-5 sm:py-4">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="inspector-title" class="text-[15px] font-semibold tracking-[-0.01em]">
						{inspected ? 'Edit Task' : 'Create Task'}
					</h2>
					{#if previewDeadlineIso}
						<TaskCountdownBadge deadlineAt={previewDeadlineIso} {status} nowMs={clock.nowMs} />
					{/if}
				</div>
				<button
					type="button"
					onclick={() => tasks.closeInspector()}
					class="rounded-lg p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Close modal"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<div class="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:space-y-5 sm:px-5 sm:py-5">
				<div class="space-y-3">
					<div class="space-y-1.5">
						<label
							for="insp-title"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Task Title
						</label>
						<input
							id="insp-title"
							type="text"
							required
							maxlength="200"
							bind:value={title}
							placeholder="What needs to get done?"
							class="w-full rounded-lg border px-3 py-2 text-[14px] font-medium outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>

					<div class="space-y-1.5">
						<label
							for="insp-description"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Task Description
						</label>
						<textarea
							id="insp-description"
							rows="3"
							maxlength="5000"
							bind:value={description}
							placeholder="Add notes, details, steps, or links..."
							class="w-full resize-y rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
						></textarea>
					</div>
				</div>

				<!-- 4-State Status & Active Stopwatch -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<span
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Status
						</span>
						{#if inspected && liveElapsed > 0}
							<span
								class="text-[11.5px] font-medium tabular-nums"
								style="color: var(--text-secondary);"
							>
								Focus time: {formatStopwatch(liveElapsed)}
							</span>
						{/if}
					</div>
					<div
						class="grid grid-cols-2 gap-1 rounded-lg p-1 sm:grid-cols-4"
						style="background-color: var(--bg-subtle);"
					>
						{#each TASK_STATUSES as s (s)}
							<button
								type="button"
								onclick={() => (status = s)}
								class="min-h-[34px] rounded-md border py-1.5 text-[11.5px] font-medium transition-colors duration-150 {status ===
								s
									? 'surface-card text-indigo-500 dark:text-indigo-400'
									: 'border-transparent'}"
								style={status === s ? '' : 'color: var(--text-secondary);'}
							>
								{s === 'not_started'
									? 'Not Started'
									: s === 'in_progress'
										? 'In Progress'
										: s === 'paused'
											? 'Paused'
											: 'Done'}
							</button>
						{/each}
					</div>
				</div>

				<!-- Horizon -->
				<div class="space-y-1.5">
					<span
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Schedule Scope
					</span>
					<div
						class="grid grid-cols-3 gap-1 rounded-lg p-1"
						style="background-color: var(--bg-subtle);"
					>
						{#each TASK_HORIZONS as h (h)}
							<button
								type="button"
								onclick={() => (horizon = h)}
								class="min-h-[34px] rounded-md border py-1.5 text-[12px] font-medium transition-colors duration-150 {horizon ===
								h
									? 'surface-card text-indigo-500 dark:text-indigo-400'
									: 'border-transparent'}"
								style={horizon === h ? '' : 'color: var(--text-secondary);'}
							>
								{h === 'today' ? 'Today' : h === 'week' ? 'Weekly' : 'Monthly'}
							</button>
						{/each}
					</div>
				</div>

				<!-- Priority -->
				<div class="space-y-1.5">
					<span
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Priority
					</span>
					<div
						class="grid grid-cols-2 gap-1 rounded-lg p-1 sm:grid-cols-4"
						style="background-color: var(--bg-subtle);"
					>
						{#each TASK_PRIORITIES as p (p)}
							<button
								type="button"
								onclick={() => (priority = p)}
								class="min-h-[34px] rounded-md border py-1.5 text-[12px] font-medium capitalize transition-colors duration-150 {priority ===
								p
									? 'surface-card text-indigo-500 dark:text-indigo-400'
									: 'border-transparent'}"
								style={priority === p ? '' : 'color: var(--text-secondary);'}
							>
								{p}
							</button>
						{/each}
					</div>
				</div>

				<!-- Scheduled Start & Deadline -->
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="space-y-1">
						<label
							for="insp-dead-date"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Deadline Date
						</label>
						<input
							id="insp-dead-date"
							type="date"
							bind:value={deadlineDate}
							class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>
					<div class="space-y-1">
						<label
							for="insp-dead-time"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Deadline Time
						</label>
						<input
							id="insp-dead-time"
							type="time"
							bind:value={deadlineTime}
							class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>

					<div class="space-y-1">
						<label
							for="insp-sched-date"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Scheduled Start Date
						</label>
						<input
							id="insp-sched-date"
							type="date"
							bind:value={scheduledDate}
							class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>
					<div class="space-y-1">
						<label
							for="insp-sched-time"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Start Time
						</label>
						<input
							id="insp-sched-time"
							type="time"
							bind:value={scheduledTime}
							class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>
				</div>

				<!-- Duration & Repeat -->
				<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
					<div class="space-y-1">
						<label
							for="insp-est"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Est. Minutes
						</label>
						<input
							id="insp-est"
							type="number"
							min="1"
							max="10080"
							placeholder="30"
							bind:value={estimatedMinutes}
							class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
					</div>

					<div class="space-y-1">
						<label
							for="insp-repeat"
							class="text-[11px] font-medium tracking-wider uppercase"
							style="color: var(--text-muted);"
						>
							Repeat
						</label>
						<select
							id="insp-repeat"
							bind:value={repeat}
							class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] capitalize outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						>
							{#each TASK_REPEATS as r (r)}
								<option value={r}>{r}</option>
							{/each}
						</select>
					</div>
				</div>

				<!-- Reminder Trigger -->
				<div class="space-y-2">
					<label
						for="insp-rem"
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Reminder Alert
					</label>
					<select
						id="insp-rem"
						bind:value={reminderMode}
						class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500"
						style="background-color: var(--bg-subtle); border-color: var(--border);"
					>
						<option value="0">At deadline</option>
						<option value="15">15 minutes before deadline</option>
						<option value="30">30 minutes before deadline</option>
						<option value="60">1 hour before deadline</option>
						<option value="custom">Custom reminder date &amp; time</option>
						<option value="none">No reminder alert</option>
					</select>

					{#if reminderMode === 'custom'}
						<div class="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
							<input
								type="date"
								aria-label="Custom reminder date"
								bind:value={customReminderDate}
								class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
								style="background-color: var(--bg-subtle); border-color: var(--border);"
							/>
							<input
								type="time"
								aria-label="Custom reminder time"
								bind:value={customReminderTime}
								class="w-full rounded-lg border px-3 py-2 text-[13px] tabular-nums outline-none focus:border-indigo-500"
								style="background-color: var(--bg-subtle); border-color: var(--border);"
							/>
						</div>
					{/if}
				</div>

				<!-- Channels -->
				<div class="hairline-t space-y-3 pt-3">
					<div class="flex items-center justify-between">
						<div>
							<div class="text-[13px] font-medium">Web Push Notification</div>
							<div class="text-[11.5px]" style="color: var(--text-muted);">
								Browser alert &amp; chime across devices
							</div>
						</div>
						<label class="inline-flex items-center">
							<input type="checkbox" bind:checked={webPush} class="sr-only" />
							<span class="toggle-track"></span>
						</label>
					</div>

					<div class="flex items-center justify-between">
						<div>
							<div class="text-[13px] font-medium">Email Reminder</div>
							<div class="max-w-[240px] truncate text-[11.5px]" style="color: var(--text-muted);">
								Send to {preferences.notificationEmail}
							</div>
						</div>
						<label class="inline-flex items-center">
							<input type="checkbox" bind:checked={email} class="sr-only" />
							<span class="toggle-track"></span>
						</label>
					</div>
				</div>
			</div>

			<div class="hairline-t flex items-center justify-between px-5 py-3.5">
				{#if inspected}
					<button
						type="button"
						onclick={handleDelete}
						class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-rose-500 transition-colors hover:bg-rose-500/10"
					>
						<Trash2 class="h-3.5 w-3.5" />
						<span>Delete</span>
					</button>
				{:else}
					<span></span>
				{/if}

				<div class="flex items-center gap-2">
					<button
						type="button"
						onclick={() => tasks.closeInspector()}
						class="rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
						style="color: var(--text-secondary);"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={isSaving || !title.trim()}
						class="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
					>
						{isSaving ? 'Saving...' : inspected ? 'Save Changes' : 'Create Task'}
					</button>
				</div>
			</div>
		</form>
	</div>
{/if}
