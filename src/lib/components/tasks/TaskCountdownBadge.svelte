<script lang="ts">
	import type { TaskStatus } from '#lib/domain/task.ts';
	import { formatCountdown } from '#lib/domain/time-buckets.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { Clock } from '@lucide/svelte';

	interface Props {
		deadlineAt: string | null;
		status: TaskStatus;
		nowMs?: number;
		showWhenEmpty?: boolean;
	}

	let { deadlineAt, status, nowMs, showWhenEmpty = false }: Props = $props();

	const ctx = getFocusFlowContext();
	const activeNowMs = $derived(nowMs ?? ctx?.clock.nowMs ?? Date.now());
	const countdown = $derived(formatCountdown(deadlineAt, activeNowMs, status));
</script>

{#if countdown.urgency !== 'none' || showWhenEmpty}
	<span
		class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium tabular-nums {countdown.urgency ===
		'overdue'
			? 'border-rose-500/30 bg-rose-500/12 text-rose-500 dark:text-rose-400'
			: countdown.urgency === 'soon'
				? 'border-amber-500/30 bg-amber-500/12 text-amber-600 dark:text-amber-400'
				: countdown.urgency === 'done'
					? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
					: countdown.urgency === 'normal'
						? 'border-indigo-500/25 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300'
						: 'border-transparent bg-black/5 dark:bg-white/5'}"
		style={countdown.urgency === 'none' ? 'color: var(--text-muted);' : ''}
		title="Time remaining until deadline"
	>
		<Clock class="h-3 w-3 shrink-0" />
		<span>{countdown.label}</span>
	</span>
{/if}
