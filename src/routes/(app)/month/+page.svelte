<script lang="ts">
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import MobileTaskLauncher from '#lib/components/tasks/MobileTaskLauncher.svelte';
	import QuickAddBar from '#lib/components/tasks/QuickAddBar.svelte';
	import TaskRow from '#lib/components/tasks/TaskRow.svelte';
	import type { TaskStatus } from '#lib/domain/task.ts';
	import { formatLocalDateKey, getTzBounds } from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { TZDate } from '@date-fns/tz';
	import { getDaysInMonth } from 'date-fns';
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';

	const { clock, preferences, tasks } = getFocusFlowContext();

	let monthOffset = $state(0);
	let selectedDateKey = $state<string | null>(null);

	const bounds = $derived(getTzBounds(clock.nowMs, preferences.timezone, { monthOffset }));
	const todayKey = $derived(formatLocalDateKey(clock.nowMs, preferences.timezone));
	const effectiveSelectedKey = $derived(selectedDateKey ?? todayKey);

	const monthLabel = $derived(
		new Intl.DateTimeFormat(undefined, {
			timeZone: preferences.timezone,
			month: 'long',
			year: 'numeric'
		}).format(new Date(bounds.startOfMonthMs))
	);

	const monthTasks = $derived.by(() => {
		if (monthOffset === 0) return tasks.buckets.month;
		return tasks.items.filter((t) => {
			if (t.deletedAt !== null) return false;
			const ref = t.deadlineAt ?? t.scheduledAt;
			if (!ref) return false;
			const ms = new Date(ref).getTime();
			return ms >= bounds.startOfMonthMs && ms <= bounds.endOfMonthMs;
		});
	});

	const milestones = $derived(
		monthTasks.filter((t) => t.horizon === 'month' || monthTasks.length > 0)
	);
	const doneCount = $derived(milestones.filter((t) => t.status === 'completed').length);
	const pct = $derived(
		milestones.length === 0 ? 0 : Math.round((doneCount / milestones.length) * 100)
	);

	const cells = $derived.by(() => {
		const startZoned = new TZDate(new Date(bounds.startOfMonthMs), preferences.timezone);
		const leadingEmpty = (startZoned.getDay() + 6) % 7;
		const totalDays = getDaysInMonth(startZoned);
		const out: Array<{ day: number; key: string; hasTasks: boolean } | null> = [];
		for (let i = 0; i < leadingEmpty; i += 1) out.push(null);
		for (let day = 1; day <= totalDays; day += 1) {
			const dt = new TZDate(
				startZoned.getFullYear(),
				startZoned.getMonth(),
				day,
				12,
				0,
				0,
				0,
				preferences.timezone
			);
			const key = formatLocalDateKey(dt, preferences.timezone);
			const hasTasks = tasks.items.some((t) => {
				if (t.deletedAt !== null) return false;
				const ref = t.deadlineAt ?? t.scheduledAt;
				return ref ? formatLocalDateKey(new Date(ref), preferences.timezone) === key : false;
			});
			out.push({ day, key, hasTasks });
		}
		return out;
	});

	const selectedDayTasks = $derived(
		tasks.items.filter((t) => {
			if (t.deletedAt !== null) return false;
			const ref = t.deadlineAt ?? t.scheduledAt;
			return ref
				? formatLocalDateKey(new Date(ref), preferences.timezone) === effectiveSelectedKey
				: false;
		})
	);

	const selectedDayLabel = $derived.by(() => {
		const [y, m, d] = effectiveSelectedKey.split('-').map((n) => Number.parseInt(n, 10));
		const dt = new TZDate(y ?? 2026, (m ?? 1) - 1, d ?? 1, 12, 0, 0, 0, preferences.timezone);
		return new Intl.DateTimeFormat(undefined, {
			timeZone: preferences.timezone,
			weekday: 'short',
			month: 'short',
			day: 'numeric'
		}).format(dt);
	});

	const handleTransition = (id: string, next: TaskStatus) => tasks.transitionStatus(id, next);
	const handleOpen = (id: string) => tasks.openInspector(id);
</script>

<PageHeader sectionLabel="This Month">
	{#snippet subtitle()}
		<div class="flex flex-wrap items-center gap-1.5">
			<button
				type="button"
				onclick={() => (monthOffset -= 1)}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Previous month"
			>
				<ChevronLeft class="h-4 w-4" />
			</button>
			<span class="font-medium" style="color: var(--text-primary);">{monthLabel}</span>
			<button
				type="button"
				onclick={() => (monthOffset += 1)}
				class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
				style="color: var(--text-secondary);"
				aria-label="Next month"
			>
				<ChevronRight class="h-4 w-4" />
			</button>
			{#if monthOffset !== 0}
				<button
					type="button"
					onclick={() => (monthOffset = 0)}
					class="ml-1 text-[12px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
				>
					Current Month
				</button>
			{/if}
		</div>
	{/snippet}
</PageHeader>

<div class="grid grid-cols-1 items-start gap-5 sm:gap-6 lg:grid-cols-12">
	<!-- Left (7 cols): Monthly Milestones -->
	<div class="min-w-0 space-y-4 lg:col-span-7">
		<div class="surface-card rounded-xl p-4 sm:p-5">
			<div class="mb-2 flex items-center justify-between">
				<h2 class="text-[14px] font-semibold tracking-[-0.01em]">
					Monthly Milestones &amp; Schedule
				</h2>
				<span class="text-[12px] font-medium tabular-nums" style="color: var(--text-secondary);">
					{doneCount} / {milestones.length} done
				</span>
			</div>
			<div
				class="mb-4 h-1 w-full overflow-hidden rounded-full sm:mb-5"
				style="background-color: var(--bg-subtle);"
			>
				<div
					class="h-full rounded-full bg-indigo-500 transition-[width] duration-300"
					style="width: {pct}%;"
				></div>
			</div>

			<div class="mb-4 md:hidden">
				<MobileTaskLauncher
					fixedHorizon="month"
					defaultDate={effectiveSelectedKey}
					label="Add monthly milestone or task..."
				/>
			</div>
			<div class="mb-4 hidden md:block">
				<QuickAddBar fixedHorizon="month" defaultDate={effectiveSelectedKey} />
			</div>

			{#if milestones.length > 0}
				{#each milestones as t (t.id)}
					<TaskRow
						task={t}
						showDate={true}
						timezone={preferences.timezone}
						onTransition={handleTransition}
						onOpen={handleOpen}
					/>
				{/each}
			{:else}
				<div class="py-8 text-center text-[13px]" style="color: var(--text-muted);">
					No milestones set for {monthLabel}.
				</div>
			{/if}
		</div>
	</div>

	<!-- Right (5 cols): Interactive Mon-Sun Calendar -->
	<div class="surface-card min-w-0 rounded-xl p-4 sm:p-5 lg:col-span-5">
		<div class="mb-2 grid grid-cols-7 gap-1 text-center">
			{#each ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as dayLabel, idx (idx)}
				<div class="py-1 text-[11px] font-medium" style="color: var(--text-muted);">
					{dayLabel}
				</div>
			{/each}
		</div>

		<div class="grid grid-cols-7 gap-1">
			{#each cells as c, idx (c ? c.key : `empty-${idx}`)}
				{#if !c}
					<div></div>
				{:else}
					{@const isToday = c.key === todayKey}
					{@const isSel = c.key === effectiveSelectedKey}
					<button
						type="button"
						onclick={() => (selectedDateKey = c.key)}
						class="relative flex h-9 flex-col items-center justify-center rounded-lg text-[12.5px] tabular-nums transition-colors {isSel
							? 'bg-indigo-600 font-semibold text-white'
							: isToday
								? 'bg-indigo-500/15 font-semibold text-indigo-400'
								: 'hover:bg-black/5 dark:hover:bg-white/5'}"
					>
						<span>{c.day}</span>
						{#if c.hasTasks}
							<span class="mt-0.5 h-1 w-1 rounded-full {isSel ? 'bg-white' : 'bg-indigo-500'}"
							></span>
						{:else}
							<span class="mt-0.5 h-1 w-1"></span>
						{/if}
					</button>
				{/if}
			{/each}
		</div>

		<div class="hairline-t mt-5 pt-4">
			<div
				class="mb-2 text-[12px] font-semibold tracking-wider uppercase"
				style="color: var(--text-muted);"
			>
				{selectedDayLabel}
			</div>
			{#if selectedDayTasks.length > 0}
				{#each selectedDayTasks as t (t.id)}
					<TaskRow
						task={t}
						compact={true}
						timezone={preferences.timezone}
						onTransition={handleTransition}
						onOpen={handleOpen}
					/>
				{/each}
			{:else}
				<div class="py-3 text-[12.5px]" style="color: var(--text-muted);">
					No tasks scheduled on this date.
				</div>
			{/if}
		</div>
	</div>
</div>
