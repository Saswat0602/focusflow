<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getFirstName, getTimeOfDayGreeting } from '#lib/domain/local-datetime.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';

	interface Props {
		sectionLabel: string;
		subtitle?: Snippet;
		actions?: Snippet;
	}

	let { sectionLabel, subtitle, actions }: Props = $props();

	const ctx = getFocusFlowContext();

	const firstName = $derived(getFirstName(ctx.userName));
	const greeting = $derived(getTimeOfDayGreeting(ctx.clock.nowMs, ctx.preferences.timezone));
</script>

<div class="mb-5 flex flex-col justify-between gap-3 sm:mb-6 sm:flex-row sm:items-center">
	<div class="min-w-0">
		<div class="flex flex-wrap items-center gap-2">
			<h1 class="text-[20px] leading-tight font-semibold tracking-[-0.02em] sm:text-[22px]">
				{greeting}, {firstName}
			</h1>
			<span
				class="rounded-full px-2.5 py-0.5 text-[11px] font-medium"
				style="background-color: var(--accent-soft); color: var(--accent);"
			>
				{sectionLabel}
			</span>
		</div>

		{#if subtitle}
			<div class="mt-1.5 text-[12.5px]" style="color: var(--text-secondary);">
				{@render subtitle()}
			</div>
		{/if}
	</div>

	{#if actions}
		<div class="flex max-w-full min-w-0 flex-wrap items-center gap-2">
			{@render actions()}
		</div>
	{/if}
</div>
