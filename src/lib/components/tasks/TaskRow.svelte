<script lang="ts">
	import type { TaskDto, TaskStatus } from '#lib/domain/task.ts';
	import { formatZonedDateTime, formatZonedTimeOnly } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { Bell, Check, Mail, Repeat } from '@lucide/svelte';
	import TaskCountdownBadge from './TaskCountdownBadge.svelte';
	import TaskStatusControl from './TaskStatusControl.svelte';

	interface Props {
		task: TaskDto;
		compact?: boolean;
		showDate?: boolean;
		timezone: string;
		nowMs?: number;
		onTransition: (taskId: string, nextStatus: TaskStatus) => void;
		onOpen: (taskId: string) => void;
	}

	let {
		task,
		compact = false,
		showDate = false,
		timezone,
		nowMs,
		onTransition,
		onOpen
	}: Props = $props();

	const ctx = getFocusFlowContext();
	const activeNowMs = $derived(nowMs ?? ctx?.clock.nowMs ?? Date.now());
	const isCompleted = $derived(task.status === 'completed');

	const timeLabel = $derived.by(() => {
		const target = task.deadlineAt ?? task.scheduledAt;
		if (!target) return '';
		return showDate ? formatZonedDateTime(target, timezone) : formatZonedTimeOnly(target, timezone);
	});

	function handleCheckbox() {
		onTransition(task.id, isCompleted ? 'not_started' : 'completed');
	}
</script>

<div
	class="group hairline-b -mx-2 flex items-start gap-3 rounded-lg px-2 py-2.5 transition-colors last:border-b-0 hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
>
	<button
		type="button"
		onclick={handleCheckbox}
		class="task-check mt-0.5 prio-{task.priority} {isCompleted ? 'checked' : ''}"
		aria-label={isCompleted ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`}
	>
		{#if isCompleted}
			<Check class="h-3 w-3" strokeWidth={3.2} />
		{/if}
	</button>

	<div class="min-w-0 flex-1">
		<button
			type="button"
			onclick={() => onOpen(task.id)}
			class="block w-full text-left focus:outline-none focus-visible:underline"
		>
			<div class="flex flex-wrap items-center gap-2">
				<span
					class="text-[13.5px] leading-snug font-medium {isCompleted
						? 'line-through opacity-50'
						: ''}"
				>
					{task.title}
				</span>

				{#if task.priority === 'urgent' || task.priority === 'high'}
					<span
						class="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase {task.priority ===
						'urgent'
							? 'bg-red-500/15 text-red-400'
							: 'bg-rose-500/12 text-rose-400'}"
					>
						{task.priority}
					</span>
				{/if}
			</div>

			{#if task.description}
				<p
					class="mt-0.5 text-[12px] {compact ? 'line-clamp-1' : 'line-clamp-2'}"
					style="color: var(--text-muted);"
				>
					{task.description}
				</p>
			{/if}
		</button>

		<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
			<TaskStatusControl
				{task}
				nowMs={activeNowMs}
				onTransition={(next: TaskStatus) => onTransition(task.id, next)}
			/>

			{#if task.deadlineAt ?? task.scheduledAt}
				<TaskCountdownBadge
					deadlineAt={task.deadlineAt ?? task.scheduledAt}
					status={task.status}
					nowMs={activeNowMs}
				/>
			{/if}

			{#if timeLabel}
				<span
					class="rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums"
					style="background-color: var(--bg-subtle); color: var(--text-secondary);"
				>
					{timeLabel}
				</span>
			{/if}

			{#if task.estimatedMinutes}
				<span class="text-[11px] tabular-nums" style="color: var(--text-muted);">
					~{task.estimatedMinutes}m
				</span>
			{/if}

			<span class="ml-auto flex items-center gap-1.5" style="color: var(--text-muted);">
				{#if task.repeat !== 'none'}
					<span title="Repeats {task.repeat}">
						<Repeat class="h-3.5 w-3.5" />
					</span>
				{/if}
				{#if task.channels.webPush}
					<span title="Web Push enabled">
						<Bell class="h-3.5 w-3.5" />
					</span>
				{/if}
				{#if task.channels.email}
					<span title="Email reminder enabled">
						<Mail class="h-3.5 w-3.5" />
					</span>
				{/if}
			</span>
		</div>
	</div>
</div>
