<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { authClient } from '#lib/auth-client.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let signingOut = $state(false);

	async function handleSignOut() {
		if (signingOut) return;
		signingOut = true;
		await authClient.signOut();
		await goto(resolve('/login'));
	}
</script>

<div class="mx-auto flex min-h-screen max-w-4xl flex-col px-4 py-8 sm:px-6">
	<header class="surface-card flex items-center justify-between rounded-2xl px-5 py-4">
		<div class="flex items-center gap-3">
			<img src={favicon} alt="FocusFlow icon" class="h-8 w-8 rounded-lg" />
			<div>
				<h1 class="text-[15px] font-semibold tracking-[-0.02em]">FocusFlow</h1>
				<p class="text-[12px]" style="color: var(--text-secondary);">
					Signed in as {data.user.email}
				</p>
			</div>
		</div>

		<button
			type="button"
			onclick={handleSignOut}
			disabled={signingOut}
			class="rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors hover:border-indigo-500/50"
			style="border-color: var(--border); color: var(--text-primary);"
		>
			{signingOut ? 'Signing out...' : 'Sign out'}
		</button>
	</header>

	<main class="mt-6 grid gap-4 sm:grid-cols-2">
		<section class="surface-card rounded-2xl p-5">
			<h2 class="text-[14px] font-semibold">Authentication Active</h2>
			<p class="mt-1.5 text-[13px]" style="color: var(--text-secondary);">
				Welcome, {data.user.name}. Better Auth + MongoDB sessions and encrypted Google refresh
				tokens are configured.
			</p>
		</section>
		<section class="surface-card rounded-2xl p-5">
			<h2 class="text-[14px] font-semibold">Next Up: Task Engine</h2>
			<p class="mt-1.5 text-[13px]" style="color: var(--text-secondary);">
				Phase 2 &amp; Phase 3 will bring task scheduling, deadlines, live countdown timers, and the
				full mobile/desktop FocusFlow workspace.
			</p>
		</section>
	</main>
</div>
