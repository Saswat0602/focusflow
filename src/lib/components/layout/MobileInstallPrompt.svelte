<script lang="ts">
	import { untrack } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { PwaInstallStore } from '#lib/stores/install.svelte.ts';
	import { Download, Share, X } from '@lucide/svelte';

	interface Props {
		forceVisible?: boolean;
	}

	let { forceVisible = false }: Props = $props();

	const ctx = getFocusFlowContext();
	const ownsStore = !ctx?.install;
	const installStore = ctx?.install ?? new PwaInstallStore();

	$effect(() => {
		if (ownsStore || forceVisible) {
			untrack(() => installStore.start(forceVisible));
			return () => {
				if (ownsStore) installStore.stop();
			};
		}
	});
</script>

{#if installStore.bannerVisible && !installStore.isStandalone}
	<div
		class="fixed inset-x-3 bottom-20 z-40 md:hidden"
		role="dialog"
		aria-modal="false"
		aria-labelledby="pwa-install-title"
	>
		<div
			class="surface-card mx-auto flex max-w-[440px] items-start gap-3 rounded-2xl p-3.5 shadow-2xl"
			style="border-color: color-mix(in srgb, var(--accent) 35%, var(--border));"
		>
			<img
				src={favicon}
				alt="FocusFlow icon"
				class="mt-0.5 h-10 w-10 shrink-0 rounded-xl shadow-sm"
			/>

			<div class="min-w-0 flex-1">
				<div class="flex items-start justify-between gap-2">
					<h3 id="pwa-install-title" class="text-[13.5px] font-semibold tracking-[-0.01em]">
						Install FocusFlow App
					</h3>
					<button
						type="button"
						onclick={() => installStore.dismissBanner()}
						class="-mt-0.5 -mr-1 rounded-md p-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
						style="color: var(--text-muted);"
						aria-label="Dismiss install prompt"
					>
						<X class="h-4 w-4" />
					</button>
				</div>

				{#if installStore.isIosSafari}
					<p class="mt-1 text-[12px] leading-relaxed" style="color: var(--text-secondary);">
						Tap <Share class="mx-0.5 inline h-3.5 w-3.5 text-indigo-500" />
						<strong class="font-medium">Share</strong> then
						<strong class="font-medium">Add to Home Screen</strong> for instant launch &amp; push alerts.
					</p>
					<div class="mt-2.5 flex items-center gap-2">
						<button
							type="button"
							onclick={() => installStore.dismissBanner()}
							class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-500"
						>
							Got it
						</button>
					</div>
				{:else if installStore.canNativeInstall}
					<p class="mt-1 text-[12px] leading-relaxed" style="color: var(--text-secondary);">
						Add FocusFlow to your home screen for quick launch, offline access &amp; instant alerts.
					</p>
					<div class="mt-2.5 flex items-center gap-2">
						<button
							type="button"
							disabled={installStore.installing}
							onclick={() => void installStore.promptInstall()}
							class="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
						>
							<Download class="h-3.5 w-3.5" />
							<span>{installStore.installing ? 'Installing...' : 'Install App'}</span>
						</button>
						<button
							type="button"
							onclick={() => installStore.dismissBanner()}
							class="rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
							style="color: var(--text-secondary);"
						>
							Not now
						</button>
					</div>
				{:else}
					<p class="mt-1 text-[12px] leading-relaxed" style="color: var(--text-secondary);">
						Open your browser menu (<strong class="font-medium">⋮</strong>) and tap
						<strong class="font-medium">Install app</strong> or
						<strong class="font-medium">Add to Home screen</strong>.
					</p>
					<div class="mt-2.5 flex items-center gap-2">
						<button
							type="button"
							onclick={() => installStore.dismissBanner()}
							class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-500"
						>
							Got it
						</button>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}
