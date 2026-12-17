<script lang="ts">
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import MobileTaskLauncher from '#lib/components/tasks/MobileTaskLauncher.svelte';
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

	const overdueCarryover = $derived(
		weekOffset === 0 && !selectedDateKey
			? weekItems.filter(
					(t) =>
						t.status !== 'completed' &&
						t.deadlineAt !== null &&
						new Date(t.deadlineAt).getTime() < clock.nowMs
				)
			: []
	);
	const weeklyGoals = $derived(
		weekItems.filter((t) => t.horizon === 'week' && !overdueCarryover.includes(t))
	);
	const scheduledDaily = $derived(
		weekItems.filter((t) => t.horizon !== 'week' && !overdueCarryover.includes(t))
	);

	const handleTransition = (id: string, next: TaskStatus) => tasks.transitionStatus(id, next);
	const handleOpen = (id: string) => tasks.openInspector(id);
</script>

<PageHeader sectionLabel="This Week">
	{#snippet subtitle()}
		<div class="flex flex-wrap items-center gap-1.5">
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
			<span class="font-medium tabular-nums" style="color: var(--text-primary);">
				{weekRangeLabel}
			</span>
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
	{/snippet}

	{#snippet actions()}
		<button
			type="button"
			onclick={() => (selectedDateKey = null)}
			class="rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors {!selectedDateKey
				? 'bg-indigo-600 text-white'
				: 'surface-card'}"
			style={!selectedDateKey ? '' : 'color: var(--text-secondary);'}
		>
			All Week ({weekItems.length})
		</button>
	{/snippet}
</PageHeader>

<!-- Interactive 7-Day Strip (Monday - Sunday) -->
<div class="surface-card mb-5 grid grid-cols-7 gap-1 rounded-xl p-1.5 sm:mb-6 sm:gap-1.5 sm:p-2">
	{#each days as d (d.key)}
		{@const selected = selectedDateKey === d.key}
		{@const isToday = d.key === todayKey}
		<button
			type="button"
			onclick={() => (selectedDateKey = selected ? null : d.key)}
			class="flex flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 py-2 transition-colors duration-150 sm:gap-1 sm:py-2.5 {selected
				? 'bg-indigo-600 text-white shadow-sm'
				: isToday
					? 'bg-indigo-500/12 text-indigo-500 dark:text-indigo-400'
					: 'hover:bg-black/5 dark:hover:bg-white/5'}"
		>
			<span
				class="text-[10px] font-medium uppercase sm:text-[11px]"
				style={selected || isToday ? '' : 'color: var(--text-muted);'}
			>
				<span class="sm:hidden">{d.weekday.slice(0, 1)}</span>
				<span class="hidden sm:inline">{d.weekday}</span>
			</span>
			<span class="text-[14px] font-semibold tabular-nums sm:text-[15px]">
				{d.dayNum}
			</span>
			<span class="flex h-1.5 items-center gap-0.5">
				{#if d.activeCount > 0}
					<span class="h-1.5 w-1.5 rounded-full {selected ? 'bg-white' : 'bg-indigo-500'}"></span>
				{/if}
			</span>
		</button>
	{/each}
</div>

<div class="mb-5 md:hidden">
	<MobileTaskLauncher
		fixedHorizon="week"
		defaultDate={selectedDateKey}
		label="Add weekly or scheduled task..."
	/>
</div>
<div class="mb-6 hidden md:block">
	<QuickAddBar fixedHorizon="week" defaultDate={selectedDateKey} />
</div>

<div class="space-y-4 sm:space-y-5">
	{#if overdueCarryover.length > 0}
		<section class="surface-card rounded-xl border-rose-500/30 p-4 sm:p-5">
			<h2
				class="mb-2 text-[13.5px] font-semibold tracking-[-0.01em] text-rose-500 dark:text-rose-400"
			>
				Overdue &amp; Attention Needed ({overdueCarryover.length})
			</h2>
			{#each overdueCarryover as t (t.id)}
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

	<section class="surface-card rounded-xl p-4 sm:p-5">
		<h2 class="mb-2 text-[13.5px] font-semibold tracking-[-0.01em]">
			Weekly Goals ({weeklyGoals.length})
		</h2>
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
			<div class="py-5 text-center text-[13px]" style="color: var(--text-muted);">
				No weekly goals for this selection.
			</div>
		{/if}
	</section>

	<section class="surface-card rounded-xl p-4 sm:p-5">
		<h2 class="mb-2 text-[13.5px] font-semibold tracking-[-0.01em]">
			Tasks This Week ({scheduledDaily.length})
		</h2>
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
			<div class="py-5 text-center text-[13px]" style="color: var(--text-muted);">
				No tasks in this range.
			</div>
		{/if}
	</section>
</div>
