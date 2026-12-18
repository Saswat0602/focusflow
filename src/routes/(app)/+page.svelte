<script lang="ts">
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import MobileTaskLauncher from '#lib/components/tasks/MobileTaskLauncher.svelte';
	import QuickAddBar from '#lib/components/tasks/QuickAddBar.svelte';
	import TaskCountdownBadge from '#lib/components/tasks/TaskCountdownBadge.svelte';
	import TaskRow from '#lib/components/tasks/TaskRow.svelte';
	import type { TaskDto, TaskStatus } from '#lib/domain/task.ts';
	import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { resolve } from '$app/paths';
	import { Bell, ChevronDown, ChevronRight, Mail, Plus, Search } from '@lucide/svelte';

	const { clock, notifications, preferences, tasks } = getFocusFlowContext();

	let completedOpen = $state(false);

	const dateHeading = $derived(
		new Intl.DateTimeFormat(undefined, {
			timeZone: preferences.timezone,
			weekday: 'long',
			month: 'short',
			day: 'numeric'
		}).format(new Date(clock.nowMs))
	);

	function matchesSearch(t: TaskDto, query: string): boolean {
		const q = query.trim().toLowerCase();
		if (!q) return true;
		return t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
	}

	const todayFiltered = $derived(
		tasks.buckets.today.filter((t) => matchesSearch(t, tasks.searchQuery))
	);
	const todayActive = $derived(todayFiltered.filter((t) => t.status !== 'completed'));
	const todayDone = $derived(todayFiltered.filter((t) => t.status === 'completed'));

	const todayActiveIds = $derived(new Set(todayActive.map((t) => t.id)));
	const weekUniqueActive = $derived(
		tasks.buckets.week.filter(
			(t) =>
				t.status !== 'completed' && !todayActiveIds.has(t.id) && matchesSearch(t, tasks.searchQuery)
		)
	);
	const weekActive = $derived(weekUniqueActive.slice(0, 5));
	const weekUniqueIds = $derived(new Set(weekUniqueActive.map((t) => t.id)));
	const monthActive = $derived(
		tasks.buckets.month
			.filter(
				(t) =>
					t.status !== 'completed' &&
					!todayActiveIds.has(t.id) &&
					!weekUniqueIds.has(t.id) &&
					matchesSearch(t, tasks.searchQuery)
			)
			.slice(0, 5)
	);

	function progressPct(done: number, total: number): number {
		return total === 0 ? 0 : Math.round((done / total) * 100);
	}

	const handleTransition = (id: string, next: TaskStatus) => tasks.transitionStatus(id, next);
	const handleOpen = (id: string) => tasks.openInspector(id);
</script>

<PageHeader>
	{#snippet subtitle()}
		<span>{dateHeading}</span>
	{/snippet}

	{#snippet actions()}
		<div class="relative w-full min-w-0 sm:w-56">
			<Search
				class="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
				style="color: var(--text-muted);"
			/>
			<input
				id="focusflow-search"
				type="text"
				bind:value={tasks.searchQuery}
				placeholder="Search tasks..."
				aria-label="Search tasks"
				class="w-full rounded-lg border border-transparent py-1.5 pr-7 pl-8 text-[12.5px] outline-none focus:border-indigo-500"
				style="background-color: var(--bg-subtle);"
			/>
			<kbd
				class="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border px-1 text-[10px] sm:inline-block"
				style="color: var(--text-muted); border-color: var(--border);"
			>
				/
			</kbd>
		</div>

		<a
			href={resolve('/(app)/notifications')}
			class="surface-card relative hidden rounded-lg p-2 transition-colors hover:border-indigo-500/50 md:inline-flex"
			style="color: var(--text-secondary);"
			aria-label="Notifications"
		>
			<Bell class="h-4 w-4" />
			{#if notifications.unreadCount > 0}
				<span class="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-indigo-500"></span>
			{/if}
		</a>
	{/snippet}
</PageHeader>

<!-- 3-Column Compact Progress Strip (Synced with Single Bucket Truth) -->
<div class="mb-4 grid grid-cols-3 gap-2 sm:mb-5 sm:gap-3.5">
	<a
		href={resolve('/(app)/today')}
		class="surface-card min-w-0 rounded-xl p-2.5 text-left transition-colors hover:border-indigo-500/40 sm:p-4"
	>
		<div class="mb-1.5 flex items-center justify-between gap-1 sm:mb-2.5">
			<span
				class="truncate text-[11.5px] font-medium sm:text-[12.5px]"
				style="color: var(--text-secondary);"
			>
				Today
			</span>
			<span class="shrink-0 text-[11.5px] font-semibold tabular-nums sm:text-[13px]">
				{tasks.buckets.metrics.today.completed}/{tasks.buckets.metrics.today.total}
			</span>
		</div>
		<div
			class="h-1 w-full overflow-hidden rounded-full"
			style="background-color: var(--bg-subtle);"
		>
			<div
				class="h-full rounded-full bg-indigo-500 transition-[width] duration-300"
				style="width: {progressPct(
					tasks.buckets.metrics.today.completed,
					tasks.buckets.metrics.today.total
				)}%;"
			></div>
		</div>
	</a>

	<a
		href={resolve('/(app)/week')}
		class="surface-card min-w-0 rounded-xl p-2.5 text-left transition-colors hover:border-indigo-500/40 sm:p-4"
	>
		<div class="mb-1.5 flex items-center justify-between gap-1 sm:mb-2.5">
			<span
				class="truncate text-[11.5px] font-medium sm:text-[12.5px]"
				style="color: var(--text-secondary);"
			>
				<span class="sm:hidden">Week</span>
				<span class="hidden sm:inline">This Week</span>
			</span>
			<span class="shrink-0 text-[11.5px] font-semibold tabular-nums sm:text-[13px]">
				{tasks.buckets.metrics.week.completed}/{tasks.buckets.metrics.week.total}
			</span>
		</div>
		<div
			class="h-1 w-full overflow-hidden rounded-full"
			style="background-color: var(--bg-subtle);"
		>
			<div
				class="h-full rounded-full bg-indigo-500 transition-[width] duration-300"
				style="width: {progressPct(
					tasks.buckets.metrics.week.completed,
					tasks.buckets.metrics.week.total
				)}%;"
			></div>
		</div>
	</a>

	<a
		href={resolve('/(app)/month')}
		class="surface-card min-w-0 rounded-xl p-2.5 text-left transition-colors hover:border-indigo-500/40 sm:p-4"
	>
		<div class="mb-1.5 flex items-center justify-between gap-1 sm:mb-2.5">
			<span
				class="truncate text-[11.5px] font-medium sm:text-[12.5px]"
				style="color: var(--text-secondary);"
			>
				<span class="sm:hidden">Month</span>
				<span class="hidden sm:inline">This Month</span>
			</span>
			<span class="shrink-0 text-[11.5px] font-semibold tabular-nums sm:text-[13px]">
				{tasks.buckets.metrics.month.completed}/{tasks.buckets.metrics.month.total}
			</span>
		</div>
		<div
			class="h-1 w-full overflow-hidden rounded-full"
			style="background-color: var(--bg-subtle);"
		>
			<div
				class="h-full rounded-full bg-indigo-500 transition-[width] duration-300"
				style="width: {progressPct(
					tasks.buckets.metrics.month.completed,
					tasks.buckets.metrics.month.total
				)}%;"
			></div>
		</div>
	</a>
</div>

<!-- Task Creation: Modal Launcher on Mobile, Quick-Add on Desktop -->
<div class="mb-5 md:hidden">
	<MobileTaskLauncher />
</div>
<div class="mb-6 hidden md:block">
	<QuickAddBar />
</div>

<!-- Balanced 2-Column Content Grid -->
<div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
	<!-- Left Column: Today's Focus -->
	<section class="surface-card min-w-0 rounded-xl p-4 sm:p-5 lg:col-span-7">
		<div class="mb-3 flex items-center justify-between">
			<h2 class="text-[14px] font-semibold tracking-[-0.01em]">Today's Focus</h2>
			<a
				href={resolve('/(app)/today')}
				class="text-[12px] font-medium text-indigo-500 hover:underline dark:text-indigo-400"
			>
				View all
			</a>
		</div>

		<div>
			{#if todayActive.length > 0}
				{#each todayActive as t (t.id)}
					<TaskRow
						task={t}
						timezone={preferences.timezone}
						onTransition={handleTransition}
						onOpen={handleOpen}
					/>
				{/each}
			{:else}
				<div class="py-8 text-center text-[13px]" style="color: var(--text-muted);">
					All clear for today. Add a task above or press <kbd
						class="rounded border px-1 py-0.5 text-[11px]"
						style="border-color: var(--border);"
					>
						N
					</kbd>.
				</div>
			{/if}
		</div>

		{#if todayDone.length > 0}
			<div class="hairline-t mt-4 pt-3">
				<button
					type="button"
					onclick={() => (completedOpen = !completedOpen)}
					class="flex items-center gap-1.5 text-[12px] font-medium"
					style="color: var(--text-muted);"
				>
					{#if completedOpen}
						<ChevronDown class="h-3.5 w-3.5" />
					{:else}
						<ChevronRight class="h-3.5 w-3.5" />
					{/if}
					<span>Completed ({todayDone.length})</span>
				</button>

				{#if completedOpen}
					<div class="mt-2">
						{#each todayDone as t (t.id)}
							<TaskRow
								task={t}
								compact={true}
								timezone={preferences.timezone}
								onTransition={handleTransition}
								onOpen={handleOpen}
							/>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</section>

	<!-- Right Column: Weekly, Monthly & Next Reminder -->
	<div class="min-w-0 space-y-4 lg:col-span-5">
		<section
			class="surface-card rounded-xl p-4 {weekActive.length === 0 ? 'hidden md:block' : ''}"
		>
			<div class="mb-2 flex items-center justify-between">
				<a
					href={resolve('/(app)/week')}
					class="text-[13.5px] font-semibold tracking-[-0.01em] transition-colors hover:text-indigo-400"
				>
					This Week
				</a>
				<button
					type="button"
					onclick={() => tasks.openInspector(null, 'week')}
					class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					title="Add Weekly Goal"
					aria-label="Add Weekly Goal"
				>
					<Plus class="h-4 w-4" />
				</button>
			</div>

			{#if weekActive.length > 0}
				{#each weekActive as t (t.id)}
					<TaskRow
						task={t}
						compact={true}
						showDate={true}
						timezone={preferences.timezone}
						onTransition={handleTransition}
						onOpen={handleOpen}
					/>
				{/each}
			{:else}
				<div class="py-4 text-[12.5px]" style="color: var(--text-muted);">
					{tasks.buckets.metrics.week.active > 0
						? "All this week's tasks are in Today's Focus."
						: 'No active weekly goals.'}
				</div>
			{/if}
		</section>

		<section
			class="surface-card rounded-xl p-4 {monthActive.length === 0 ? 'hidden md:block' : ''}"
		>
			<div class="mb-2 flex items-center justify-between">
				<a
					href={resolve('/(app)/month')}
					class="text-[13.5px] font-semibold tracking-[-0.01em] transition-colors hover:text-indigo-400"
				>
					This Month
				</a>
				<button
					type="button"
					onclick={() => tasks.openInspector(null, 'month')}
					class="rounded-md p-1 hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					title="Add Monthly Milestone"
					aria-label="Add Monthly Milestone"
				>
					<Plus class="h-4 w-4" />
				</button>
			</div>

			{#if monthActive.length > 0}
				{#each monthActive as t (t.id)}
					<TaskRow
						task={t}
						compact={true}
						showDate={true}
						timezone={preferences.timezone}
						onTransition={handleTransition}
						onOpen={handleOpen}
					/>
				{/each}
			{:else}
				<div class="py-4 text-[12.5px]" style="color: var(--text-muted);">
					{tasks.buckets.metrics.month.active > 0
						? 'No additional tasks later this month.'
						: 'No active monthly milestones.'}
				</div>
			{/if}
		</section>

		<section class="surface-card flex items-center justify-between gap-3 rounded-xl p-4">
			<div class="min-w-0">
				<div
					class="mb-1 text-[11px] font-medium tracking-wider uppercase"
					style="color: var(--text-muted);"
				>
					Next Reminder
				</div>
				{#if tasks.nextReminder}
					<div class="truncate text-[13px] font-medium">{tasks.nextReminder.task.title}</div>
					<div
						class="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px]"
						style="color: var(--text-secondary);"
					>
						<TaskCountdownBadge
							deadlineAt={tasks.nextReminder.triggerAt}
							status={tasks.nextReminder.task.status}
							nowMs={clock.nowMs}
						/>
						<span class="tabular-nums">
							{formatZonedDateTime(tasks.nextReminder.triggerAt, preferences.timezone)}
						</span>
					</div>
				{:else}
					<div class="text-[12.5px]" style="color: var(--text-muted);">
						No upcoming reminders scheduled.
					</div>
				{/if}
			</div>

			{#if tasks.nextReminder}
				<div class="flex shrink-0 items-center gap-1.5">
					{#if tasks.nextReminder.task.channels.webPush}
						<span class="rounded-lg bg-indigo-500/15 p-1.5 text-indigo-400">
							<Bell class="h-3.5 w-3.5" />
						</span>
					{/if}
					{#if tasks.nextReminder.task.channels.email}
						<span class="rounded-lg bg-indigo-500/15 p-1.5 text-indigo-400">
							<Mail class="h-3.5 w-3.5" />
						</span>
					{/if}
				</div>
			{/if}
		</section>
	</div>
</div>
