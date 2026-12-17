<script lang="ts">
	import QuickAddBar from '#lib/components/tasks/QuickAddBar.svelte';
	import TaskRow from '#lib/components/tasks/TaskRow.svelte';
	import type { TaskStatus } from '#lib/domain/task.ts';
	import { formatLocalDateKey, getTzBounds } from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { TZDate } from '@date-fns/tz';
	import { addDays } from 'date-fns';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';

	const { clock, preferences, tasks } = getFocusFlowContext();

	let weekOffset = $state(0);
	let selectedDateKey = $state<string | null>(null);

	const bounds = $derived(getTzBounds(clock.nowMs, preferences.timezone, { weekOffset }));
	const todayKey = $derived(formatLocalDateKey(clock.nowMs, preferences.timezone));

	const weekRangeLabel = $derived.by(() => {
		const fmt = new Intl.DateTimeFormat(undefined, {
			timeZone: preferences.timezone,
			month: 'short',
			day: 'numeric'
		});
		return `${fmt.format(new Date(bounds.startOfWeekMs))} – ${fmt.format(new Date(bounds.endOfWeekMs))}`;
	});

	const days = $derived.by(() => {
		const startZoned = new TZDate(new Date(bounds.startOfWeekMs), preferences.timezone);
		return Array.from({ length: 7 }, (_, idx) => {
			const d = addDays(startZoned, idx);
			const key = formatLocalDateKey(d, preferences.timezone);
			const activeCount = tasks.items.filter((t) => {
				if (t.deletedAt !== null || t.status === 'completed') return false;
				const ref = t.deadlineAt ?? t.scheduledAt;
				return ref ? formatLocalDateKey(new Date(ref), preferences.timezone) === key : false;
			}).length;
			return {
				key,
				weekday: new Intl.DateTimeFormat(undefined, {
					timeZone: preferences.timezone,
					weekday: 'short'
				}).format(d),
				dayNum: d.getDate(),
				activeCount
			};
		});
	});

	const weekItems = $derived.by(() => {
		if (weekOffset === 0 && !selectedDateKey) {
			return tasks.buckets.week;
		}
		return tasks.items.filter((t) => {
			if (t.deletedAt !== null) return false;
			const ref = t.deadlineAt ?? t.scheduledAt;
			if (selectedDateKey) {
				return ref
					? formatLocalDateKey(new Date(ref), preferences.timezone) === selectedDateKey
					: false;
			}
			if (!ref) return weekOffset === 0 && t.horizon === 'week';
			const ms = new Date(ref).getTime();
			return ms >= bounds.startOfWeekMs && ms <= bounds.endOfWeekMs;
		});
	});

	const weeklyGoals = $derived(weekItems.filter((t) => t.horizon === 'week'));
	const scheduledDaily = $derived(weekItems.filter((t) => t.horizon !== 'week'));

	const handleTransition = (id: string, next: TaskStatus) => tasks.transitionStatus(id, next);
	const handleOpen = (id: string) => tasks.openInspector(id);
</script>

<div class="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
	<div>
		<h1 class="text-[22px] font-semibold tracking-[-0.02em]">This Week</h1>
		<div class="mt-1 flex items-center gap-2">
			<button
				type="button"
				onclick={() => {
					weekOffset -= 1;
					selectedDateKey = null;
				}}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Previous week"
			>
				<ChevronLeft class="h-4 w-4" />
			</button>
			<span class="text-[13px] font-medium tabular-nums">{weekRangeLabel}</span>
			<button
				type="button"
				onclick={() => {
					weekOffset += 1;
					selectedDateKey = null;
				}}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Next week"
			>
				<ChevronRight class="h-4 w-4" />
			</button>
			{#if weekOffset !== 0}
				<button
					type="button"
					onclick={() => {
						weekOffset = 0;
						selectedDateKey = null;
					}}
					class="ml-1 text-[12px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
				>
					Current Week
				</button>
			{/if}
		</div>
	</div>

	<button
		type="button"
		onclick={() => (selectedDateKey = null)}
		class="self-start rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors {!selectedDateKey
			? 'bg-indigo-600 text-white'
			: 'surface-card'}"
		style={!selectedDateKey ? '' : 'color: var(--text-secondary);'}
	>
		All Week
	</button>
</div>

<!-- Interactive 7-Day Strip (Monday - Sunday) -->
<div class="mb-6 grid grid-cols-7 gap-2">
	{#each days as d (d.key)}
		{@const selected = selectedDateKey === d.key}
		{@const isToday = d.key === todayKey}
		<button
			type="button"
			onclick={() => (selectedDateKey = selected ? null : d.key)}
			class="surface-card flex flex-col items-center gap-1 rounded-xl px-1 py-3 transition-all {selected
				? 'border-indigo-500 ring-1 ring-indigo-500/35'
				: 'hover:border-indigo-500/40'}"
		>
			<span
				class="text-[10.5px] font-medium uppercase"
				style="color: {isToday ? 'var(--accent)' : 'var(--text-muted)'};"
			>
				{d.weekday}
			</span>
			<span class="text-[15px] font-semibold tabular-nums {isToday ? 'text-indigo-400' : ''}">
				{d.dayNum}
			</span>
			<span class="flex h-1.5 items-center gap-0.5">
				{#if d.activeCount > 0}
					<span class="h-1.5 w-1.5 rounded-full bg-indigo-500"></span>
				{/if}
			</span>
		</button>
	{/each}
</div>

<div class="mb-6">
	<QuickAddBar fixedHorizon="week" defaultDate={selectedDateKey} />
</div>

<div class="space-y-5">
	<section class="surface-card rounded-xl p-5">
		<h2 class="mb-2 text-[13.5px] font-semibold tracking-[-0.01em]">Weekly Goals</h2>
		{#if weeklyGoals.length > 0}
			{#each weeklyGoals as t (t.id)}
				<TaskRow
					task={t}
					showDate={true}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		{:else}
			<div class="py-6 text-center text-[13px]" style="color: var(--text-muted);">
				No weekly goals for this selection.
			</div>
		{/if}
	</section>

	<section class="surface-card rounded-xl p-5">
		<h2 class="mb-2 text-[13.5px] font-semibold tracking-[-0.01em]">Scheduled This Week</h2>
		{#if scheduledDaily.length > 0}
			{#each scheduledDaily as t (t.id)}
				<TaskRow
					task={t}
					showDate={true}
					timezone={preferences.timezone}
					onTransition={handleTransition}
					onOpen={handleOpen}
				/>
			{/each}
		{:else}
			<div class="py-6 text-center text-[13px]" style="color: var(--text-muted);">
				No scheduled tasks in this range.
			</div>
		{/if}
	</section>
</div>
