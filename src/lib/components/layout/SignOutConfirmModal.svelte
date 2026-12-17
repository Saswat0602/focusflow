<script lang="ts">
	import { authClient } from '#lib/auth-client.ts';
	import { attachModalBackHandler } from '#lib/client/modal-history.ts';
	import { wipeAllFocusFlowIdb } from '#lib/client/offline-queue.ts';
	import { unsubscribeCurrentDevice } from '#lib/client/push-manager.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { LogOut, X } from '@lucide/svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();
	let signingOut = $state(false);

	$effect(() => {
		if (!open) return;
		return attachModalBackHandler(onClose);
	});

	async function confirmSignOut() {
		if (signingOut) return;
		signingOut = true;
		try {
			await unsubscribeCurrentDevice().catch(() => undefined);
			await wipeAllFocusFlowIdb().catch(() => undefined);
			await authClient.signOut();
			onClose();
			await goto(resolve('/login'));
		} finally {
			signingOut = false;
		}
	}
</script>

{#if open}
	<div
		class="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
		role="dialog"
		aria-modal="true"
		aria-labelledby="signout-modal-title"
	>
		<button
			type="button"
			disabled={signingOut}
			onclick={onClose}
			class="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
			aria-label="Cancel sign out"
		></button>

		<div
			class="pb-safe relative w-full max-w-[400px] rounded-t-2xl border p-5 shadow-2xl sm:rounded-2xl sm:p-6"
			style="background-color: var(--bg-card); border-color: var(--border);"
		>
			<div class="flex items-start justify-between gap-3">
				<div class="flex items-center gap-2.5">
					<span
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 text-rose-500 dark:text-rose-400"
					>
						<LogOut class="h-4 w-4" />
					</span>
					<h2 id="signout-modal-title" class="text-[15.5px] font-semibold tracking-[-0.01em]">
						Sign out of FocusFlow?
					</h2>
				</div>
				<button
					type="button"
					disabled={signingOut}
					onclick={onClose}
					class="rounded-lg p-1.5 transition-colors hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Close sign out dialog"
				>
					<X class="h-4 w-4" />
				</button>
			</div>

			<p class="mt-3 text-[13px] leading-relaxed" style="color: var(--text-secondary);">
				You will need to sign back in with Google to access your synced tasks and receive Web Push
				alerts on this device.
			</p>

			<div class="mt-5 flex items-center justify-end gap-2.5">
				<button
					type="button"
					disabled={signingOut}
					onclick={onClose}
					class="rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/5"
					style="border-color: var(--border); color: var(--text-secondary);"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={signingOut}
					onclick={() => void confirmSignOut()}
					class="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-rose-500 disabled:opacity-60"
				>
					<LogOut class="h-3.5 w-3.5" />
					<span>{signingOut ? 'Signing out...' : 'Sign out'}</span>
				</button>
			</div>
		</div>
	</div>
{/if}
