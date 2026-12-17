<script lang="ts">
	import {
		TASK_HORIZONS,
		TASK_PRIORITIES,
		type CreateTaskInput,
		type TaskDto,
		type TaskHorizon,
		type TaskPriority
	} from '#lib/domain/task.ts';
	import { localPartsToIso } from '#lib/domain/local-datetime.ts';
	import { formatLocalDateKey } from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { Bell, Mail, Plus, SlidersHorizontal } from '@lucide/svelte';

	interface Props {
		fixedHorizon?: TaskHorizon | null;
		defaultDate?: string | null;
		timezone?: string;
		onCreate?: (input: CreateTaskInput) => Promise<TaskDto | null>;
	}

	let { fixedHorizon = null, defaultDate = null, timezone, onCreate }: Props = $props();

	const ctx = getFocusFlowContext();
	const activeTimezone = $derived(timezone ?? ctx?.preferences.timezone ?? 'UTC');

	let title = $state('');
	let selectedHorizon = $state<TaskHorizon>('today');
	let priority = $state<TaskPriority>('medium');
	let dueDate = $state('');
	let deadlineTime = $state('');
	let webPush = $state(true);
	let email = $state(true);
	let isSubmitting = $state(false);

	$effect(() => {
		if (fixedHorizon) {
			selectedHorizon = fixedHorizon;
		}
	});

	$effect(() => {
		if (defaultDate !== null) {
			dueDate = defaultDate;
		}
	});

	async function handleSubmit(e: SubmitEvent) {
		e.preventDefault();
		const cleanTitle = title.trim();
		if (!cleanTitle || isSubmitting) return;

		isSubmitting = true;
		try {
			const effectiveHorizon = fixedHorizon ?? selectedHorizon;
			const targetDate =
				dueDate || (deadlineTime ? formatLocalDateKey(Date.now(), activeTimezone) : '');
			const deadlineAt = targetDate
				? localPartsToIso(targetDate, deadlineTime, activeTimezone, 23, 59)
				: null;

			const reminders =
				deadlineAt && (webPush || email)
					? [{ offsetMinutes: deadlineTime ? 0 : 60, channels: { webPush, email } }]
					: [];

			const payload: CreateTaskInput = {
				id: crypto.randomUUID(),
				title: cleanTitle,
				description: '',
				status: 'not_started',
				priority,
				horizon: effectiveHorizon,
				scheduledAt: null,
				deadlineAt,
				estimatedMinutes: null,
				repeat: 'none',
				channels: { webPush, email },
				reminders,
				idempotencyKey: crypto.randomUUID()
			};

			const handler = onCreate ?? ((data: CreateTaskInput) => ctx.tasks.createTask(data));
			const created = await handler(payload);
			if (created) {
				title = '';
				deadlineTime = '';
			}
		} finally {
			isSubmitting = false;
		}
	}
	function handleOpenModal() {
		ctx.tasks.openInspector(null, fixedHorizon ?? selectedHorizon, dueDate || null, title.trim());
		title = '';
	}
</script>

<form
	onsubmit={handleSubmit}
	class="surface-card flex flex-wrap items-center gap-2 rounded-xl px-3.5 py-2.5 transition-colors focus-within:border-indigo-500/60"
>
	<Plus class="h-4 w-4 shrink-0" style="color: var(--text-muted);" />
	<input
		type="text"
		bind:value={title}
		placeholder="Add a task and press Enter..."
		autocomplete="off"
		aria-label="Quick add task title"
		class="min-w-[180px] flex-1 border-none bg-transparent p-0 text-[13.5px] outline-none placeholder:text-gray-500 focus:ring-0"
	/>

	<div class="ml-auto flex flex-wrap items-center gap-2">
		{#if !fixedHorizon}
			<select
				bind:value={selectedHorizon}
				aria-label="Task scope"
				class="h-9 cursor-pointer rounded-lg border py-1.5 pr-9 pl-2.5 text-[12px] leading-normal font-medium outline-none focus:border-indigo-500"
				style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
			>
				{#each TASK_HORIZONS as h (h)}
					<option value={h}>{h === 'today' ? 'Today' : h === 'week' ? 'Weekly' : 'Monthly'}</option>
				{/each}
			</select>
		{/if}

		<select
			bind:value={priority}
			aria-label="Task priority"
			class="h-9 cursor-pointer rounded-lg border py-1.5 pr-9 pl-2.5 text-[12px] leading-normal font-medium capitalize outline-none focus:border-indigo-500"
			style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
		>
			{#each TASK_PRIORITIES as p (p)}
				<option value={p}>{p}</option>
			{/each}
		</select>

		<input
			type="date"
			bind:value={dueDate}
			aria-label="Deadline date"
			title="Deadline date"
			class="h-9 rounded-lg border px-2.5 py-1.5 text-[12px] leading-normal tabular-nums outline-none focus:border-indigo-500"
			style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
		/>

		<input
			type="time"
			bind:value={deadlineTime}
			aria-label="Deadline time"
			title="Deadline time"
			class="h-9 rounded-lg border px-2.5 py-1.5 text-[12px] leading-normal tabular-nums outline-none focus:border-indigo-500"
			style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
		/>

		<button
			type="button"
			onclick={() => (webPush = !webPush)}
			title="Toggle Web Push Notification"
			aria-pressed={webPush}
			class="flex h-9 w-9 items-center justify-center rounded-lg border transition-colors {webPush
				? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-500 dark:text-indigo-400'
				: 'border-transparent'}"
			style={webPush ? '' : 'color: var(--text-muted); background-color: var(--bg-subtle);'}
		>
			<Bell class="h-3.5 w-3.5" />
		</button>

		<button
			type="button"
			onclick={() => (email = !email)}
			title="Toggle Email Reminder"
			aria-pressed={email}
			class="flex h-9 w-9 items-center justify-center rounded-lg border transition-colors {email
				? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-500 dark:text-indigo-400'
				: 'border-transparent'}"
			style={email ? '' : 'color: var(--text-muted); background-color: var(--bg-subtle);'}
		>
			<Mail class="h-3.5 w-3.5" />
		</button>

		{#if ctx}
			<button
				type="button"
				onclick={handleOpenModal}
				title="Open full modal with description & options"
				class="inline-flex h-9 items-center gap-1 rounded-lg border px-2.5 text-[12px] font-medium transition-colors hover:border-indigo-500/50"
				style="background-color: var(--bg-subtle); border-color: var(--border); color: var(--text-secondary);"
			>
				<SlidersHorizontal class="h-3 w-3" />
				<span>Details</span>
			</button>
		{/if}

		<button
			type="submit"
			disabled={isSubmitting || !title.trim()}
			class="h-9 rounded-lg bg-indigo-600 px-3.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
		>
			{isSubmitting ? 'Adding...' : 'Add'}
		</button>
	</div>
</form>
