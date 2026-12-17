<script lang="ts">
	import type { TaskHorizon } from '#lib/domain/task.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { Plus, SlidersHorizontal } from '@lucide/svelte';

	interface Props {
		fixedHorizon?: TaskHorizon | null;
		defaultDate?: string | null;
		label?: string;
	}

	let {
		fixedHorizon = null,
		defaultDate = null,
		label = 'Add a task (title, description & deadline)...'
	}: Props = $props();

	const { tasks } = getFocusFlowContext();

	function handleOpenModal() {
		tasks.openInspector(null, fixedHorizon ?? 'today', defaultDate, '');
	}
</script>

<button
	type="button"
	onclick={handleOpenModal}
	class="surface-card flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors hover:border-indigo-500/50 active:scale-[0.995]"
>
	<span class="flex min-w-0 items-center gap-2.5">
		<span
			class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm"
		>
			<Plus class="h-4 w-4" />
		</span>
		<span class="truncate text-[13.5px] font-medium" style="color: var(--text-secondary);">
			{label}
		</span>
	</span>
	<span
		class="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium"
		style="background-color: var(--bg-subtle); color: var(--text-muted);"
	>
		<SlidersHorizontal class="h-3 w-3" />
		<span>New</span>
	</span>
</button>
