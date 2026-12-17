<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		description?: string;
		action?: Snippet;
		children: Snippet;
	}

	let { title, description, action, children }: Props = $props();
</script>

<section class="space-y-3">
	<div class="flex flex-wrap items-end justify-between gap-2 pb-1">
		<div>
			<h2 class="text-[14px] font-semibold tracking-[-0.01em]">{title}</h2>
			{#if description}
				<p class="mt-0.5 text-[12.5px]" style="color: var(--text-secondary);">
					{description}
				</p>
			{/if}
		</div>
		{#if action}
			<div>{@render action()}</div>
		{/if}
	</div>

	<div
		class="hairline-t divide-y"
		style="border-color: var(--border-subtle); --tw-divide-opacity: 1;"
	>
		{@render children()}
	</div>
</section>
