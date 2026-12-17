<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { INSTALL_DISMISS_STORAGE_KEY, isIosNeedsInstall } from '#lib/client/push-manager.ts';
	import { Download, Share, X } from '@lucide/svelte';

	const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

	interface BeforeInstallPromptEvent extends Event {
		prompt(): Promise<void>;
		userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
	}

	interface Props {
		forceVisible?: boolean;
	}

	let { forceVisible = false }: Props = $props();

	let deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
	let visible = $state(false);
	let iosGuide = $state(false);
	let installing = $state(false);

	function isStandaloneApp(): boolean {
		if (typeof window === 'undefined') return false;
		return (
			window.matchMedia('(display-mode: standalone)').matches ||
			('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true)
		);
	}

	function isMobileEnvironment(): boolean {
		if (typeof window === 'undefined') return false;
		return (
			window.matchMedia('(max-width: 767px)').matches ||
			/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
		);
	}

	function isRecentlyDismissed(): boolean {
		try {
			const raw = localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY);
			if (!raw) return false;
			const ts = Number.parseInt(raw, 10);
			return Number.isFinite(ts) && Date.now() - ts < DISMISS_TTL_MS;
		} catch {
			return false;
		}
	}

	$effect(() => {
		if (typeof window === 'undefined') return;
		if (isStandaloneApp()) return;

		if (forceVisible) {
			iosGuide = isIosNeedsInstall();
			visible = true;
		} else if (isMobileEnvironment() && !isRecentlyDismissed()) {
			iosGuide = isIosNeedsInstall();
			visible = true;
		}

		const handleBeforeInstall = (ev: Event) => {
			ev.preventDefault();
			deferredPrompt = ev as BeforeInstallPromptEvent;
			if (!isStandaloneApp() && !isRecentlyDismissed() && isMobileEnvironment()) {
				visible = true;
			}
		};

		const handleInstalled = () => {
			deferredPrompt = null;
			visible = false;
		};

		window.addEventListener('beforeinstallprompt', handleBeforeInstall);
		window.addEventListener('appinstalled', handleInstalled);

		return () => {
			window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
			window.removeEventListener('appinstalled', handleInstalled);
		};
	});

	function dismiss() {
		visible = false;
		try {
			localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(Date.now()));
		} catch {
			// Ignore storage quota / privacy errors
		}
	}

	async function handleInstall() {
		if (!deferredPrompt || installing) return;
		installing = true;
		try {
			await deferredPrompt.prompt();
			const choice = await deferredPrompt.userChoice;
			deferredPrompt = null;
			if (choice.outcome === 'accepted') {
				visible = false;
			} else {
				dismiss();
			}
		} finally {
			installing = false;
		}
	}
</script>

{#if visible}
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
						onclick={dismiss}
						class="-mt-0.5 -mr-1 rounded-md p-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
						style="color: var(--text-muted);"
						aria-label="Dismiss install prompt"
					>
						<X class="h-4 w-4" />
					</button>
				</div>

				{#if iosGuide}
					<p class="mt-1 text-[12px] leading-relaxed" style="color: var(--text-secondary);">
						Tap <Share class="mx-0.5 inline h-3.5 w-3.5 text-indigo-500" />
						<strong class="font-medium">Share</strong> then
						<strong class="font-medium">Add to Home Screen</strong> for instant launch &amp; push alerts.
					</p>
					<div class="mt-2.5 flex items-center gap-2">
						<button
							type="button"
							onclick={dismiss}
							class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-500"
						>
							Got it
						</button>
					</div>
				{:else if deferredPrompt}
					<p class="mt-1 text-[12px] leading-relaxed" style="color: var(--text-secondary);">
						Add FocusFlow to your home screen for quick launch, offline access &amp; instant alerts.
					</p>
					<div class="mt-2.5 flex items-center gap-2">
						<button
							type="button"
							disabled={installing}
							onclick={handleInstall}
							class="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
						>
							<Download class="h-3.5 w-3.5" />
							<span>{installing ? 'Installing...' : 'Install App'}</span>
						</button>
						<button
							type="button"
							onclick={dismiss}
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
							onclick={dismiss}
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
