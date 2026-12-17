<script lang="ts">
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import MobileTaskLauncher from '#lib/components/tasks/MobileTaskLauncher.svelte';
	import QuickAddBar from '#lib/components/tasks/QuickAddBar.svelte';
	import TaskRow from '#lib/components/tasks/TaskRow.svelte';
	import type { TaskDto, TaskStatus } from '#lib/domain/task.ts';
	import { getTzBounds } from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';

	const { clock, preferences, tasks } = getFocusFlowContext();

	let dayOffset = $state(0);
	let filterMode = $state<'all' | 'active' | 'in_progress' | 'completed' | 'high'>('all');

	const bounds = $derived(
		getTzBounds(clock.nowMs, preferences.timezone, { todayOffset: dayOffset })
	);

	const headerLabel = $derived.by(() => {
		const d = new Date(bounds.startOfTodayMs);
		const formatted = new Intl.DateTimeFormat(undefined, {
			timeZone: preferences.timezone,
			weekday: dayOffset === 0 ? undefined : 'short',
			month: 'short',
			day: 'numeric'
		}).format(d);
		return dayOffset === 0 ? `Today, ${formatted}` : formatted;
	});

	const dayTasks = $derived.by(() => {
		let base: TaskDto[];
		if (dayOffset === 0) {
			base = tasks.buckets.today;
		} else {
			base = tasks.items.filter((t) => {
				if (t.deletedAt !== null) return false;
				const ref = t.deadlineAt ?? t.scheduledAt;
				if (!ref) return false;
				const ms = new Date(ref).getTime();
				return ms >= bounds.startOfTodayMs && ms <= bounds.endOfTodayMs;
			});
		}

		if (filterMode === 'active') return base.filter((t) => t.status !== 'completed');
		if (filterMode === 'in_progress') return base.filter((t) => t.status === 'in_progress');
		if (filterMode === 'completed') return base.filter((t) => t.status === 'completed');
		if (filterMode === 'high') {
			return base.filter((t) => t.priority === 'high' || t.priority === 'urgent');
		}
		return base;
	});

	const overdue = $derived(
		dayTasks.filter(
			(t) =>
				t.status !== 'completed' &&
				t.deadlineAt !== null &&
				new Date(t.deadlineAt).getTime() < clock.nowMs
		)
	);
	const inProgress = $derived(
		dayTasks.filter((t) => t.status === 'in_progress' && !overdue.includes(t))
	);
	const scheduled = $derived(
		dayTasks.filter(
			(t) =>
				t.status !== 'completed' &&
				!overdue.includes(t) &&
				!inProgress.includes(t) &&
				(t.deadlineAt !== null || t.scheduledAt !== null)
		)
	);
	const anytime = $derived(
		dayTasks.filter(
			(t) =>
				t.status !== 'completed' &&
				!overdue.includes(t) &&
				!inProgress.includes(t) &&
				!scheduled.includes(t)
		)
	);
	const completed = $derived(dayTasks.filter((t) => t.status === 'completed'));

	const filterOptions: Array<[typeof filterMode, string]> = [
		['all', 'All'],
		['active', 'Active'],
		['in_progress', 'In Progress'],
		['completed', 'Completed'],
		['high', 'High Priority']
	];

	const handleTransition = (id: string, next: TaskStatus) => tasks.transitionStatus(id, next);
	const handleOpen = (id: string) => tasks.openInspector(id);
</script>

<PageHeader sectionLabel="Today">
	{#snippet subtitle()}
		<div class="flex flex-wrap items-center gap-1.5">
			<button
				type="button"
				onclick={() => (dayOffset -= 1)}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Previous day"
			>
				<ChevronLeft class="h-4 w-4" />
			</button>
			<span class="font-medium tabular-nums" style="color: var(--text-primary);">
				{headerLabel}
			</span>
			<button
				type="button"
				onclick={() => (dayOffset += 1)}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Next day"
			>
				<ChevronRight class="h-4 w-4" />
			</button>
			{#if dayOffset !== 0}
				<button
					type="button"
					onclick={() => (dayOffset = 0)}
					class="ml-1 text-[12px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
				>
					Back to Today
				</button>
			{/if}
		</div>
	{/snippet}

	{#snippet actions()}
		<div
			class="flex max-w-full flex-wrap items-center gap-1 rounded-lg p-1"
			style="background-color: var(--bg-subtle);"
		>
			{#each filterOptions as [val, label] (val)}
				<button
					type="button"
					onclick={() => (filterMode = val)}
					class="rounded-md border px-2.5 py-1 text-[12px] font-medium transition-colors duration-150 {filterMode ===
					val
						? 'surface-card text-indigo-500 dark:text-indigo-400'
						: 'border-transparent'}"
					style={filterMode === val ? '' : 'color: var(--text-secondary);'}
				>
					{label}
				</button>
			{/each}
		</div>
	{/snippet}
</PageHeader>

<div class="mb-5 md:hidden">
	<MobileTaskLauncher fixedHorizon="today" defaultDate={bounds.todayKey} />
</div>
<div class="mb-6 hidden md:block">
	<QuickAddBar fixedHorizon="today" defaultDate={bounds.todayKey} />
</div>

<div class="space-y-4">
	{#if overdue.length > 0}
		<section class="surface-card rounded-xl p-4 sm:p-5">
			<h2
				class="mb-2 text-[12px] font-semibold tracking-wider text-rose-500 uppercase dark:text-rose-400"
			>
				Overdue ({overdue.length})
			</h2>
			{#each overdue as t (t.id)}
				<TaskRow
					task={t}
					showDate={true}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		</section>
	{/if}

	{#if inProgress.length > 0}
		<section class="surface-card rounded-xl p-4 sm:p-5">
			<h2
				class="mb-2 text-[12px] font-semibold tracking-wider text-emerald-500 uppercase dark:text-emerald-400"
			>
				In Progress ({inProgress.length})
			</h2>
			{#each inProgress as t (t.id)}
				<TaskRow
					task={t}
					showDate={dayOffset !== 0}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		</section>
	{/if}

	{#if scheduled.length > 0}
		<section class="surface-card rounded-xl p-4 sm:p-5">
			<h2
				class="mb-2 text-[12px] font-semibold tracking-wider uppercase"
				style="color: var(--text-muted);"
			>
				Scheduled ({scheduled.length})
			</h2>
			{#each scheduled as t (t.id)}
				<TaskRow
					task={t}
					showDate={dayOffset !== 0}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		</section>
	{/if}

	{#if anytime.length > 0}
		<section class="surface-card rounded-xl p-4 sm:p-5">
			<h2
				class="mb-2 text-[12px] font-semibold tracking-wider uppercase"
				style="color: var(--text-muted);"
			>
				Anytime ({anytime.length})
			</h2>
			{#each anytime as t (t.id)}
				<TaskRow
					task={t}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		</section>
	{/if}

	{#if completed.length > 0}
		<section class="surface-card rounded-xl p-4 sm:p-5">
			<h2
				class="mb-2 text-[12px] font-semibold tracking-wider uppercase"
				style="color: var(--text-muted);"
			>
				Completed ({completed.length})
			</h2>
			{#each completed as t (t.id)}
				<TaskRow
					task={t}
					compact={true}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		</section>
	{/if}

	{#if dayTasks.length === 0}
		<div
			class="surface-card rounded-xl py-12 text-center text-[13px]"
			style="color: var(--text-muted);"
		>
			No tasks matching this view.
		</div>
	{/if}
</div>
