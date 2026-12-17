<script lang="ts">
	import type { TaskDto, TaskStatus } from '#lib/domain/task.ts';
	import { computeElapsedSeconds, formatStopwatch } from '#lib/domain/time-buckets.ts';
	import { Pause, Play } from '@lucide/svelte';

	interface Props {
		task: TaskDto;
		nowMs: number;
		onTransition: (nextStatus: TaskStatus) => void;
	}

	let { task, nowMs, onTransition }: Props = $props();

	const elapsed = $derived(computeElapsedSeconds(task, nowMs));
	const hasElapsed = $derived(
		elapsed > 0 || task.status === 'in_progress' || task.status === 'paused'
	);

	function handleToggleRun(e: MouseEvent) {
		e.stopPropagation();
		if (task.status === 'in_progress') {
			onTransition('paused');
		} else {
			onTransition('in_progress');
		}
	}
</script>

{#if task.status === 'completed'}
	{#if elapsed > 0}
		<span
			class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums"
			style="background-color: var(--bg-subtle); color: var(--text-muted);"
			title="Logged focus time"
		>
			{formatStopwatch(elapsed)} spent
		</span>
	{/if}
{:else}
	<button
		type="button"
		onclick={handleToggleRun}
		class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors {task.status ===
		'in_progress'
			? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-600 hover:bg-emerald-500/25 dark:text-emerald-400'
			: task.status === 'paused'
				? 'border-amber-500/30 bg-amber-500/12 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400'
				: 'border-transparent bg-black/5 hover:bg-indigo-500/15 hover:text-indigo-400 dark:bg-white/[0.06]'}"
		style={task.status === 'not_started' ? 'color: var(--text-secondary);' : ''}
		aria-label={task.status === 'in_progress'
			? 'Pause task timer'
			: task.status === 'paused'
				? 'Resume task timer'
				: 'Start task timer'}
		title={task.status === 'in_progress'
			? 'In Progress — click to pause'
			: task.status === 'paused'
				? 'Paused — click to resume'
				: 'Not Started — click to start'}
	>
		{#if task.status === 'in_progress'}
			<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
			<Pause class="h-2.5 w-2.5" />
			<span>{formatStopwatch(elapsed)}</span>
		{:else if task.status === 'paused'}
			<Play class="h-2.5 w-2.5" />
			<span>Paused · {formatStopwatch(elapsed)}</span>
		{:else}
			<Play class="h-2.5 w-2.5" />
			<span>{hasElapsed ? `Resume ${formatStopwatch(elapsed)}` : 'Start'}</span>
		{/if}
	</button>
{/if}
