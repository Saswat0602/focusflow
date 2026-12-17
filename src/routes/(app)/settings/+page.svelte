<script lang="ts">
	import { authClient } from '#lib/auth-client.ts';
	import { wipeAllFocusFlowIdb } from '#lib/client/offline-queue.ts';
	import { unsubscribeCurrentDevice } from '#lib/client/push-manager.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import type { SafeSessionDto } from '#lib/server/auth/session-presenter.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Bell, CheckCircle2, LogOut, Mail, RefreshCw, ShieldCheck, Trash2 } from '@lucide/svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const { notifications, preferences, tasks } = getFocusFlowContext();

	let emailInput = $state('');
	let pendingEmail = $state<string | null>(null);
	let otpCode = $state('');
	let timezoneMode = $state<'auto' | 'manual'>('auto');
	let timezoneInput = $state('UTC');
	let soundEnabled = $state(true);
	let defaultOffset = $state('15');
	let defaultWebPush = $state(true);
	let defaultEmail = $state(true);
	let isSaving = $state(false);
	let isVerifyingOtp = $state(false);

	let sessions = $state<SafeSessionDto[]>([]);
	let googleStatus = $state<{
		connected: boolean;
		hasRefreshToken: boolean;
		accessTokenExpiresAt: string | null;
	}>({ connected: false, hasRefreshToken: false, accessTokenExpiresAt: null });
	let refreshingGoogle = $state(false);

	const supportedTimezones = $derived.by(() => {
		if (typeof Intl !== 'undefined' && 'supportedValuesOf' in Intl) {
			return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf(
				'timeZone'
			);
		}
		return ['UTC', 'Asia/Kolkata', 'America/New_York', 'Europe/London'];
	});

	$effect(() => {
		if (data.prefs) {
			preferences.hydrate(data.prefs);
			pendingEmail = data.prefs.pendingEmail;
		}
		emailInput = preferences.notificationEmail;
		timezoneMode = preferences.timezoneMode;
		timezoneInput = preferences.timezone;
		soundEnabled = preferences.soundEnabled;
		defaultOffset =
			preferences.defaultReminderOffsetMinutes === null
				? 'none'
				: String(preferences.defaultReminderOffsetMinutes);
		defaultWebPush = preferences.defaultChannels.webPush;
		defaultEmail = preferences.defaultChannels.email;
		void loadSessions();
	});

	async function loadSessions() {
		try {
			const res = await fetch('/api/account/sessions');
			if (!res.ok) return;
			const body = (await res.json()) as {
				sessions: SafeSessionDto[];
				googleAccount: {
					connected: boolean;
					hasRefreshToken: boolean;
					accessTokenExpiresAt: string | null;
				};
			};
			sessions = body.sessions;
			googleStatus = body.googleAccount;
		} catch {
			// Ignore
		}
	}

	async function handleSavePreferences(e: SubmitEvent) {
		e.preventDefault();
		if (isSaving) return;
		isSaving = true;
		try {
			const res = await fetch('/api/preferences', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					theme: preferences.theme,
					timezoneMode,
					timezone: timezoneInput,
					soundEnabled,
					notificationEmail: emailInput.trim(),
					defaultChannels: { webPush: defaultWebPush, email: defaultEmail },
					defaultReminderOffsetMinutes:
						defaultOffset === 'none' ? null : Number.parseInt(defaultOffset, 10)
				})
			});
			const body = (await res.json()) as {
				preferences?: import('#lib/server/preferences/preferences-repository.ts').PreferencesResponseDto;
				verificationSent?: boolean;
				warning?: string | null;
				error?: string;
			};

			if (!res.ok || !body.preferences) {
				tasks.pushToast({ kind: 'error', message: body.error || 'Could not save preferences' });
				return;
			}

			preferences.hydrate(body.preferences);
			pendingEmail = body.preferences.pendingEmail;
			if (body.verificationSent) {
				tasks.pushToast({
					kind: 'info',
					message: `Verification code sent to ${body.preferences.pendingEmail}`
				});
			} else if (body.warning) {
				tasks.pushToast({ kind: 'error', message: body.warning });
			} else {
				tasks.pushToast({ kind: 'info', message: 'Settings saved' });
			}
		} finally {
			isSaving = false;
		}
	}

	async function handleVerifyOtp(e: SubmitEvent) {
		e.preventDefault();
		if (isVerifyingOtp || !otpCode.trim()) return;
		isVerifyingOtp = true;
		try {
			const res = await fetch('/api/preferences/verify-email', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ code: otpCode.trim() })
			});
			const body = (await res.json()) as {
				preferences?: import('#lib/server/preferences/preferences-repository.ts').PreferencesResponseDto;
				error?: string;
			};
			if (!res.ok || !body.preferences) {
				tasks.pushToast({ kind: 'error', message: body.error || 'Invalid code' });
				return;
			}
			preferences.hydrate(body.preferences);
			emailInput = body.preferences.notificationEmail;
			pendingEmail = null;
			otpCode = '';
			tasks.pushToast({ kind: 'info', message: 'Notification email verified!' });
		} finally {
			isVerifyingOtp = false;
		}
	}

	async function handleRefreshGoogleToken() {
		if (refreshingGoogle) return;
		refreshingGoogle = true;
		try {
			const res = await fetch('/api/account/sessions', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'refresh-google' })
			});
			const body = (await res.json()) as { accessTokenExpiresAt?: string | null; error?: string };
			if (!res.ok) {
				tasks.pushToast({ kind: 'error', message: body.error || 'Token refresh failed' });
				return;
			}
			googleStatus = {
				...googleStatus,
				accessTokenExpiresAt: body.accessTokenExpiresAt ?? googleStatus.accessTokenExpiresAt
			};
			tasks.pushToast({ kind: 'info', message: 'Google OAuth token refreshed cleanly' });
		} finally {
			refreshingGoogle = false;
		}
	}

	async function handleRevokeOtherSessions() {
		const res = await fetch('/api/account/sessions', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'revoke-others' })
		});
		if (res.ok) {
			await loadSessions();
			tasks.pushToast({ kind: 'info', message: 'Signed out all other sessions' });
		}
	}

	async function handleSignOut() {
		await unsubscribeCurrentDevice();
		await wipeAllFocusFlowIdb();
		await authClient.signOut();
		await goto(resolve('/login'));
	}
</script>

<div class="space-y-6">
	<PageHeader sectionLabel="Settings">
		{#snippet subtitle()}
			<span>
				Manage timezone accuracy, verified reminder email, Web Push devices, and Google OAuth
				sessions.
			</span>
		{/snippet}

		{#snippet actions()}
			<button
				type="button"
				onclick={handleSignOut}
				class="surface-card inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-medium text-rose-500 hover:border-rose-500/40 dark:text-rose-400"
			>
				<LogOut class="h-4 w-4" />
				<span>Sign out</span>
			</button>
		{/snippet}
	</PageHeader>

	<div class="grid grid-cols-1 gap-5 sm:gap-6 lg:grid-cols-12">
		<!-- Left: Preferences & Email Verification -->
		<form
			onsubmit={handleSavePreferences}
			class="surface-card space-y-5 rounded-xl p-4 sm:p-5 lg:col-span-7"
		>
			<h2 class="text-[14px] font-semibold">Timezone &amp; Reminder Preferences</h2>

			<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<div class="space-y-1.5">
					<label
						for="pref-tz-mode"
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Timezone Mode
					</label>
					<select
						id="pref-tz-mode"
						bind:value={timezoneMode}
						class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500"
						style="background-color: var(--bg-subtle); border-color: var(--border);"
					>
						<option value="auto">Auto-detect from browser</option>
						<option value="manual">Manual fixed timezone</option>
					</select>
				</div>

				<div class="space-y-1.5">
					<label
						for="pref-tz"
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Active Timezone
					</label>
					<select
						id="pref-tz"
						bind:value={timezoneInput}
						disabled={timezoneMode === 'auto'}
						class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500 disabled:opacity-60"
						style="background-color: var(--bg-subtle); border-color: var(--border);"
					>
						{#each supportedTimezones as tz (tz)}
							<option value={tz}>{tz}</option>
						{/each}
					</select>
				</div>
			</div>

			<div class="space-y-1.5">
				<div class="flex flex-wrap items-center justify-between gap-1.5">
					<label
						for="pref-email"
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Notification Email
					</label>
					<span
						class="inline-flex items-center gap-1 text-[11px] text-emerald-500 dark:text-emerald-400"
					>
						<CheckCircle2 class="h-3.5 w-3.5 shrink-0" />
						<span class="truncate">Verified: {preferences.notificationEmail}</span>
					</span>
				</div>
				<input
					id="pref-email"
					type="email"
					bind:value={emailInput}
					placeholder="you@gmail.com"
					class="w-full rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-indigo-500"
					style="background-color: var(--bg-subtle); border-color: var(--border);"
				/>
				<p class="text-[11.5px]" style="color: var(--text-muted);">
					Changing to a non-Google email sends a 6-digit verification code to prevent unauthorized
					email relay.
				</p>
			</div>

			<div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
				<div class="space-y-1.5">
					<label
						for="pref-offset"
						class="text-[11px] font-medium tracking-wider uppercase"
						style="color: var(--text-muted);"
					>
						Default Reminder Lead Time
					</label>
					<select
						id="pref-offset"
						bind:value={defaultOffset}
						class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500"
						style="background-color: var(--bg-subtle); border-color: var(--border);"
					>
						<option value="0">At deadline</option>
						<option value="15">15 minutes before</option>
						<option value="30">30 minutes before</option>
						<option value="60">1 hour before</option>
						<option value="none">Disabled by default</option>
					</select>
				</div>

				<div class="flex items-center justify-between pt-5">
					<span class="text-[13px] font-medium">Alert Chime Audio</span>
					<label class="inline-flex items-center">
						<input type="checkbox" bind:checked={soundEnabled} class="sr-only" />
						<span class="toggle-track"></span>
					</label>
				</div>
			</div>

			<div class="hairline-t flex flex-wrap items-center justify-between gap-4 pt-3">
				<div class="flex items-center gap-5">
					<label class="inline-flex items-center gap-2 text-[12.5px]">
						<input type="checkbox" bind:checked={defaultWebPush} class="rounded text-indigo-600" />
						<span>Default Web Push</span>
					</label>
					<label class="inline-flex items-center gap-2 text-[12.5px]">
						<input type="checkbox" bind:checked={defaultEmail} class="rounded text-indigo-600" />
						<span>Default Email</span>
					</label>
				</div>

				<button
					type="submit"
					disabled={isSaving}
					class="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
				>
					{isSaving ? 'Saving...' : 'Save Preferences'}
				</button>
			</div>
		</form>

		<!-- Right: Pending Email OTP + Push Devices + Google Auth & Sessions -->
		<div class="space-y-5 lg:col-span-5">
			{#if pendingEmail}
				<form
					onsubmit={handleVerifyOtp}
					class="surface-card space-y-3 rounded-xl border-indigo-500/40 p-5"
				>
					<div class="flex items-center gap-2 text-[13.5px] font-semibold">
						<Mail class="h-4 w-4 text-indigo-400" />
						<span>Verify {pendingEmail}</span>
					</div>
					<p class="text-[12px]" style="color: var(--text-secondary);">
						Enter the 6-digit verification code sent to activate this email address.
					</p>
					<div class="flex items-center gap-2">
						<input
							type="text"
							maxlength="6"
							bind:value={otpCode}
							placeholder="123456"
							class="w-36 rounded-lg border px-3 py-2 text-[14px] tracking-widest tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
						<button
							type="submit"
							disabled={isVerifyingOtp}
							class="rounded-lg bg-indigo-600 px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-indigo-500"
						>
							{isVerifyingOtp ? 'Verifying...' : 'Confirm'}
						</button>
					</div>
				</form>
			{/if}

			<section class="surface-card space-y-3 rounded-xl p-5">
				<div class="flex items-center justify-between">
					<h2 class="flex items-center gap-2 text-[14px] font-semibold">
						<Bell class="h-4 w-4 text-indigo-400" />
						<span>Registered Web Push Devices</span>
					</h2>
					{#if notifications.pushStatus !== 'granted'}
						<button
							type="button"
							onclick={() => notifications.enablePush()}
							class="rounded-lg bg-indigo-600 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-indigo-500"
						>
							Enable Here
						</button>
					{/if}
				</div>

				{#if notifications.devices.length === 0}
					<p class="text-[12.5px]" style="color: var(--text-muted);">
						No browser push devices registered yet.
					</p>
				{:else}
					<div class="space-y-2">
						{#each notifications.devices as device (device.id)}
							<div
								class="flex items-center justify-between rounded-lg px-3 py-2"
								style="background-color: var(--bg-subtle);"
							>
								<div class="min-w-0">
									<div class="truncate text-[12.5px] font-medium">{device.deviceLabel}</div>
									<div class="text-[11px]" style="color: var(--text-muted);">
										Updated {new Date(device.updatedAt).toLocaleDateString()}
									</div>
								</div>
								<button
									type="button"
									onclick={() => notifications.removeDevice(device.id)}
									class="rounded p-1.5 text-rose-400 hover:bg-rose-500/10"
									aria-label="Remove push device"
								>
									<Trash2 class="h-3.5 w-3.5" />
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</section>

			<section class="surface-card space-y-3 rounded-xl p-5">
				<div class="flex items-center justify-between">
					<h2 class="flex items-center gap-2 text-[14px] font-semibold">
						<ShieldCheck class="h-4 w-4 text-emerald-400" />
						<span>Google OAuth &amp; Sessions</span>
					</h2>
					<button
						type="button"
						disabled={refreshingGoogle || !googleStatus.hasRefreshToken}
						onclick={handleRefreshGoogleToken}
						class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/5"
						style="background-color: var(--bg-subtle);"
					>
						<RefreshCw class="h-3 w-3 {refreshingGoogle ? 'animate-spin' : ''}" />
						<span>Test Refresh</span>
					</button>
				</div>

				<div class="rounded-lg p-3 text-[12px]" style="background-color: var(--bg-subtle);">
					<div class="flex justify-between">
						<span style="color: var(--text-secondary);">Google Refresh Token</span>
						<span
							class="font-medium {googleStatus.hasRefreshToken
								? 'text-emerald-400'
								: 'text-amber-400'}"
						>
							{googleStatus.hasRefreshToken ? 'Encrypted & Active' : 'Not stored yet'}
						</span>
					</div>
				</div>

				{#if sessions.length > 1}
					<button
						type="button"
						onclick={handleRevokeOtherSessions}
						class="w-full rounded-lg border py-1.5 text-[12px] font-medium text-rose-400 hover:bg-rose-500/10"
						style="border-color: var(--border);"
					>
						Revoke {sessions.length - 1} Other Active Session{sessions.length - 1 === 1 ? '' : 's'}
					</button>
				{/if}

				<div class="space-y-1.5">
					{#each sessions as s (s.id)}
						<div
							class="flex items-center justify-between text-[11.5px]"
							style="color: var(--text-secondary);"
						>
							<span class="truncate">{s.userAgent || 'Browser Session'}</span>
							<span class="shrink-0 tabular-nums">
								{s.isCurrent ? 'Current' : s.maskedIp || 'Active'}
							</span>
						</div>
					{/each}
				</div>
			</section>
		</div>
	</div>
</div>
