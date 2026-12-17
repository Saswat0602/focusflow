<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { authClient } from '#lib/auth-client.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let isSigningIn = $state(false);
	let errorMessage = $state<string | null>(null);
	let isDark = $state(true);

	$effect(() => {
		errorMessage = data.authError;
		isDark = document.documentElement.classList.contains('dark');
	});

	function toggleTheme() {
		isDark = !isDark;
		document.documentElement.classList.toggle('dark', isDark);
		try {
			localStorage.setItem('focusflow_theme', isDark ? 'dark' : 'light');
		} catch {
			// Ignore storage failures in restricted contexts
		}
	}

	async function handleGoogleSignIn() {
		if (isSigningIn) return;
		isSigningIn = true;
		errorMessage = null;

		try {
			const res = await authClient.signIn.social({
				provider: 'google',
				callbackURL: data.redirectTo
			});

			if (res?.error) {
				errorMessage = res.error.message || 'Unable to sign in with Google.';
				isSigningIn = false;
			} else if (res?.data && 'url' in res.data && typeof res.data.url === 'string') {
				window.location.assign(res.data.url);
			} else {
				errorMessage = 'Did not receive Google authorization URL. Please try again.';
				isSigningIn = false;
			}
		} catch (err) {
			errorMessage =
				err instanceof Error ? err.message : 'Network error while connecting to Google.';
			isSigningIn = false;
		}
	}
</script>

<div class="relative flex min-h-screen flex-col justify-between px-4 py-6 sm:px-6">
	<header class="mx-auto flex w-full max-w-5xl items-center justify-between">
		<div class="flex items-center gap-2.5">
			<img src={favicon} alt="FocusFlow icon" class="h-7 w-7 rounded-[8px] shadow-sm" />
			<span class="text-[15px] font-semibold tracking-[-0.02em]">FocusFlow</span>
		</div>

		<button
			type="button"
			onclick={toggleTheme}
			class="surface-card rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors hover:border-indigo-500/40"
			style="color: var(--text-secondary);"
			aria-label="Toggle Light/Dark Mode"
		>
			{isDark ? 'Light Mode' : 'Dark Mode'}
		</button>
	</header>

	<main class="mx-auto my-8 w-full max-w-[420px]">
		<div class="surface-card rounded-2xl p-6 sm:p-8">
			<div class="mb-6 flex flex-col items-start gap-3">
				<img src={favicon} alt="" class="h-11 w-11 rounded-xl shadow-md" />
				<div>
					<h1 class="text-[22px] leading-tight font-semibold tracking-[-0.02em]">
						Sign in to FocusFlow
					</h1>
					<p class="mt-1.5 text-[13.5px] leading-relaxed" style="color: var(--text-secondary);">
						Plan deadlines, track live task timers, and receive synced Web Push and email reminders
						across laptop and mobile.
					</p>
				</div>
			</div>

			{#if errorMessage}
				<div
					role="alert"
					class="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12.5px] text-rose-400"
				>
					{errorMessage}
				</div>
			{/if}

			<button
				type="button"
				onclick={handleGoogleSignIn}
				disabled={isSigningIn}
				class="flex w-full items-center justify-center gap-3 rounded-xl bg-indigo-600 px-4 py-3 text-[13.5px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
			>
				<svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
					<path
						fill="#FFFFFF"
						d="M21.35 11.1h-9.17v2.98h5.26c-.23 1.4-1.6 4.1-5.26 4.1-3.17 0-5.75-2.62-5.75-5.85s2.58-5.85 5.75-5.85c1.8 0 3.01.77 3.7 1.43l2.52-2.43C16.78 3.97 14.68 3 12.18 3 7.02 3 2.84 7.18 2.84 12.33s4.18 9.33 9.34 9.33c5.39 0 8.97-3.79 8.97-9.13 0-.61-.07-1.08-.15-1.43Z"
					/>
				</svg>
				<span>{isSigningIn ? 'Connecting to Google...' : 'Continue with Google'}</span>
			</button>

			<div class="mt-6 space-y-2.5 border-t pt-5" style="border-color: var(--border-subtle);">
				<div
					class="flex items-center justify-between text-[12px]"
					style="color: var(--text-muted);"
				>
					<span>Encrypted MongoDB sync</span>
					<span>PWA Offline Ready</span>
				</div>
				<p class="text-[11.5px] leading-relaxed" style="color: var(--text-muted);">
					Uses secure HTTP-only rolling sessions and encrypted Google OAuth refresh tokens stored
					server-side.
				</p>
			</div>
		</div>
	</main>

	<footer
		class="mx-auto w-full max-w-5xl text-center text-[11.5px]"
		style="color: var(--text-muted);"
	>
		FocusFlow — Minimalist Task, Timer &amp; Reminder Workspace
	</footer>
</div>
