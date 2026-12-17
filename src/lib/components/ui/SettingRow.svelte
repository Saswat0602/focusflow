<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		forId?: string;
		hint?: string;
		inlineMobile?: boolean;
		meta?: Snippet;
		children: Snippet;
	}

	let { label, forId, hint, inlineMobile = false, meta, children }: Props = $props();
</script>

<div
	class="flex gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 {inlineMobile
		? 'flex-row items-center justify-between'
		: 'flex-col'}"
	style="border-color: var(--border-subtle);"
>
	<div class="min-w-0 flex-1">
		<div class="flex flex-wrap items-center gap-2">
			{#if forId}
				<label for={forId} class="text-[13.5px] font-medium">
					{label}
				</label>
			{:else}
				<span class="text-[13.5px] font-medium">{label}</span>
			{/if}
			{#if meta}
				{@render meta()}
			{/if}
		</div>
		{#if hint}
			<p class="mt-0.5 text-[12px] leading-relaxed" style="color: var(--text-muted);">
				{hint}
			</p>
		{/if}
	</div>

	<div class="{inlineMobile ? 'shrink-0' : 'w-full sm:w-auto sm:min-w-[230px]'} shrink-0">
		{@render children()}
	</div>
</div>
