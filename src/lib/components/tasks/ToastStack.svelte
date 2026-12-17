<script lang="ts">
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { X } from '@lucide/svelte';

	const { tasks } = getFocusFlowContext();
</script>

<div
	class="pointer-events-none fixed right-4 bottom-20 z-50 flex w-[350px] max-w-[calc(100vw-32px)] flex-col gap-2.5 md:right-5 md:bottom-5"
	aria-live="polite"
>
	{#each tasks.toasts as toast (toast.id)}
		<div
			class="surface-card pointer-events-auto rounded-xl px-4 py-3 shadow-2xl {toast.kind ===
			'error'
				? 'border-rose-500/40'
				: 'border-indigo-500/30'}"
		>
			<div class="flex items-start justify-between gap-2">
				<div class="min-w-0 flex-1">
					<p class="text-[13px] font-medium">{toast.message}</p>
					{#if toast.detail}
						<p class="mt-0.5 text-[11.5px]" style="color: var(--text-muted);">{toast.detail}</p>
					{/if}
				</div>
				<button
					type="button"
					onclick={() => tasks.dismissToast(toast.id)}
					class="rounded p-1 hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-muted);"
					aria-label="Dismiss notification"
				>
					<X class="h-3.5 w-3.5" />
				</button>
			</div>

			{#if toast.actionLabel || toast.secondaryLabel}
				<div class="mt-2.5 flex items-center gap-2">
					{#if toast.actionLabel && toast.onAction}
						<button
							type="button"
							onclick={() => {
								void toast.onAction?.();
								tasks.dismissToast(toast.id);
							}}
							class="flex-1 rounded-lg bg-indigo-600 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500"
						>
							{toast.actionLabel}
						</button>
					{/if}
					{#if toast.secondaryLabel && toast.onSecondary}
						<button
							type="button"
							onclick={() => {
								void toast.onSecondary?.();
								tasks.dismissToast(toast.id);
							}}
							class="flex-1 rounded-lg py-1.5 text-[12px] font-medium transition-colors"
							style="background-color: var(--bg-subtle); color: var(--text-primary);"
						>
							{toast.secondaryLabel}
						</button>
					{/if}
				</div>
			{/if}
		</div>
	{/each}
</div>
