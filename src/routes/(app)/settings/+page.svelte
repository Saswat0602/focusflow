<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { authClient } from '#lib/auth-client.ts';
	import { wipeAllFocusFlowIdb } from '#lib/client/offline-queue.ts';
	import { unsubscribeCurrentDevice } from '#lib/client/push-manager.ts';
	import PageHeader from '#lib/components/layout/PageHeader.svelte';
	import SettingRow from '#lib/components/ui/SettingRow.svelte';
	import SettingSection from '#lib/components/ui/SettingSection.svelte';
	import type { SafeSessionDto } from '#lib/server/auth/session-presenter.ts';
	import { getFocusFlowContext } from '#lib/stores/context.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { CheckCircle2, Download, LogOut, Mail, RefreshCw, Trash2 } from '@lucide/svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const { notifications, preferences, tasks, install } = getFocusFlowContext();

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
		const serverPrefs = data.prefs;
		untrack(() => {
			if (serverPrefs) {
				preferences.hydrate(serverPrefs);
				pendingEmail = serverPrefs.pendingEmail;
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
		});
	});

	onMount(() => {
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
			// Ignore transient load errors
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

	async function handleVerifyOtp() {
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

<div class="mx-auto max-w-3xl space-y-10 pb-6">
	<PageHeader sectionLabel="Settings">
		{#snippet subtitle()}
			<span>
				Timezone accuracy, verified reminder email, push devices, and Google OAuth sessions.
			</span>
		{/snippet}

		{#snippet actions()}
			<button
				type="button"
				onclick={handleSignOut}
				class="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium text-rose-500 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
				style="border-color: var(--border);"
			>
				<LogOut class="h-3.5 w-3.5" />
				<span>Sign out</span>
			</button>
		{/snippet}
	</PageHeader>

	<!-- Flat Hairline-Divided Preferences Form (Zero Nested Box Clutter) -->
	<form onsubmit={handleSavePreferences} class="space-y-9">
		<SettingSection
			title="Time & Schedule"
			description="Controls daily bucket resets, countdown math, and reminder times."
		>
			<SettingRow
				label="Timezone detection"
				forId="pref-tz-mode"
				hint="Match your current browser timezone automatically or lock a fixed zone."
			>
				<select
					id="pref-tz-mode"
					bind:value={timezoneMode}
					class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500 sm:w-56"
					style="background-color: var(--bg-subtle); border-color: var(--border);"
				>
					<option value="auto">Auto-detect</option>
					<option value="manual">Manual fixed</option>
				</select>
			</SettingRow>

			<SettingRow label="Active timezone" forId="pref-tz">
				<select
					id="pref-tz"
					bind:value={timezoneInput}
					disabled={timezoneMode === 'auto'}
					class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500 disabled:opacity-55 sm:w-56"
					style="background-color: var(--bg-subtle); border-color: var(--border);"
				>
					{#each supportedTimezones as tz (tz)}
						<option value={tz}>{tz}</option>
					{/each}
				</select>
			</SettingRow>
		</SettingSection>

		<SettingSection
			title="Reminders & Alerts"
			description="Configure email verification, alert lead times, and sound chimes."
		>
			<SettingRow
				label="Notification email"
				forId="pref-email"
				hint="Custom non-Google addresses require a 6-digit confirmation code."
			>
				{#snippet meta()}
					<span
						class="inline-flex items-center gap-1 text-[11px] text-emerald-500 dark:text-emerald-400"
					>
						<CheckCircle2 class="h-3.5 w-3.5 shrink-0" />
						<span>Verified</span>
					</span>
				{/snippet}
				<input
					id="pref-email"
					type="email"
					bind:value={emailInput}
					placeholder="you@gmail.com"
					class="w-full rounded-lg border px-3 py-2 text-[13px] outline-none focus:border-indigo-500 sm:w-64"
					style="background-color: var(--bg-subtle); border-color: var(--border);"
				/>
			</SettingRow>

			{#if pendingEmail}
				<div class="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center">
					<div class="min-w-0">
						<div class="flex items-center gap-1.5 text-[13px] font-medium text-indigo-400">
							<Mail class="h-3.5 w-3.5 shrink-0" />
							<span class="truncate">Confirm {pendingEmail}</span>
						</div>
						<p class="mt-0.5 text-[12px]" style="color: var(--text-muted);">
							Enter the 6-digit verification code sent to activate alerts here.
						</p>
					</div>
					<div class="flex shrink-0 items-center gap-2">
						<input
							type="text"
							maxlength="6"
							bind:value={otpCode}
							placeholder="123456"
							class="w-28 rounded-lg border px-3 py-1.5 text-[13.5px] tracking-widest tabular-nums outline-none focus:border-indigo-500"
							style="background-color: var(--bg-subtle); border-color: var(--border);"
						/>
						<button
							type="button"
							disabled={isVerifyingOtp}
							onclick={() => void handleVerifyOtp()}
							class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
						>
							{isVerifyingOtp ? 'Verifying...' : 'Confirm'}
						</button>
					</div>
				</div>
			{/if}

			<SettingRow label="Default reminder timing" forId="pref-offset">
				<select
					id="pref-offset"
					bind:value={defaultOffset}
					class="w-full rounded-lg border py-2 pr-9 pl-3 text-[13px] outline-none focus:border-indigo-500 sm:w-56"
					style="background-color: var(--bg-subtle); border-color: var(--border);"
				>
					<option value="0">At deadline</option>
					<option value="15">15 minutes before</option>
					<option value="30">30 minutes before</option>
					<option value="60">1 hour before</option>
					<option value="none">Disabled by default</option>
				</select>
			</SettingRow>

			<SettingRow
				label="Alert chime sound"
				hint="Play a subtle chime when a reminder arrives in an open tab."
			>
				<div class="flex sm:justify-end">
					<label class="inline-flex cursor-pointer items-center gap-2.5">
						<input type="checkbox" bind:checked={soundEnabled} class="sr-only" />
						<span class="toggle-track"></span>
						<span class="text-[12.5px]" style="color: var(--text-secondary);">
							{soundEnabled ? 'Enabled' : 'Muted'}
						</span>
					</label>
				</div>
			</SettingRow>

			<SettingRow
				label="Default delivery channels"
				hint="Channels enabled automatically for newly created tasks."
			>
				<div class="flex flex-wrap items-center gap-4 sm:justify-end">
					<label class="inline-flex cursor-pointer items-center gap-2 text-[13px]">
						<input type="checkbox" bind:checked={defaultWebPush} class="rounded text-indigo-600" />
						<span>Web Push</span>
					</label>
					<label class="inline-flex cursor-pointer items-center gap-2 text-[13px]">
						<input type="checkbox" bind:checked={defaultEmail} class="rounded text-indigo-600" />
						<span>Email</span>
					</label>
				</div>
			</SettingRow>
		</SettingSection>

		<div class="flex justify-end">
			<button
				type="submit"
				disabled={isSaving}
				class="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-500 disabled:opacity-50"
			>
				{isSaving ? 'Saving...' : 'Save Preferences'}
			</button>
		</div>
	</form>

	<!-- FocusFlow App & Push Devices (Clean Hairline Rows) -->
	<SettingSection
		title="App & Push Devices"
		description="Install FocusFlow as a native app and manage browser push alerts."
	>
		{#snippet action()}
			{#if notifications.pushStatus !== 'granted'}
				<button
					type="button"
					onclick={() => notifications.enablePush()}
					class="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-indigo-500"
				>
					Enable Push Here
				</button>
			{/if}
		{/snippet}

		{#if install}
			<SettingRow
				label="Install FocusFlow App"
				hint="Add to your phone or desktop home screen for instant launch and offline sync."
			>
				<div class="flex flex-col items-start gap-2 sm:items-end">
					{#if install.isStandalone}
						<span
							class="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-emerald-500 dark:text-emerald-400"
						>
							<CheckCircle2 class="h-3.5 w-3.5" />
							<span>Installed on this device</span>
						</span>
					{:else}
						<button
							type="button"
							disabled={install.installing}
							onclick={() => void install.promptInstall()}
							class="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
						>
							<Download class="h-3.5 w-3.5" />
							<span>
								{install.installing
									? 'Installing...'
									: install.canNativeInstall
										? 'Install App'
										: 'Install FocusFlow'}
							</span>
						</button>

						{#if install.manualHintOpen}
							<p class="text-[11.5px] sm:text-right" style="color: var(--text-muted);">
								{#if install.isIosSafari}
									In Safari, tap Share then Add to Home Screen.
								{:else}
									In Chrome or Edge, click the Install icon in the address bar or Menu → Install
									FocusFlow.
								{/if}
							</p>
						{/if}
					{/if}
				</div>
			</SettingRow>
		{/if}

		{#if notifications.devices.length === 0}
			<p class="py-4 text-[13px]" style="color: var(--text-muted);">
				No browser push devices registered yet.
			</p>
		{:else}
			{#each notifications.devices as device (device.id)}
				<div class="flex items-center justify-between gap-4 py-3.5">
					<div class="min-w-0">
						<div class="truncate text-[13.5px] font-medium">{device.deviceLabel}</div>
						<div class="mt-0.5 text-[12px]" style="color: var(--text-muted);">
							Updated {new Date(device.updatedAt).toLocaleDateString()}
						</div>
					</div>
					<button
						type="button"
						onclick={() => notifications.removeDevice(device.id)}
						class="rounded-md p-1.5 text-rose-500 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
						aria-label="Remove push device"
					>
						<Trash2 class="h-4 w-4" />
					</button>
				</div>
			{/each}
		{/if}
	</SettingSection>

	<!-- Google OAuth & Sessions (Clean Hairline Rows) -->
	<SettingSection
		title="Account & Sessions"
		description="Encrypted Google OAuth refresh token and active devices signed into FocusFlow."
	>
		{#snippet action()}
			<button
				type="button"
				disabled={refreshingGoogle || !googleStatus.hasRefreshToken}
				onclick={handleRefreshGoogleToken}
				class="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors hover:border-indigo-500/40 disabled:opacity-50"
				style="border-color: var(--border); color: var(--text-secondary);"
			>
				<RefreshCw class="h-3.5 w-3.5 {refreshingGoogle ? 'animate-spin' : ''}" />
				<span>Test Refresh</span>
			</button>
		{/snippet}

		<SettingRow label="Google refresh token" hint="Stored encrypted via Better Auth in MongoDB.">
			<div class="flex sm:justify-end">
				<span
					class="text-[12.5px] font-medium {googleStatus.hasRefreshToken
						? 'text-emerald-500 dark:text-emerald-400'
						: 'text-amber-500 dark:text-amber-400'}"
				>
					{googleStatus.hasRefreshToken ? 'Encrypted & Active' : 'Not stored yet'}
				</span>
			</div>
		</SettingRow>

		{#each sessions as s (s.id)}
			<div class="flex items-center justify-between gap-4 py-3.5 text-[12.5px]">
				<span class="min-w-0 truncate" style="color: var(--text-secondary);">
					{s.userAgent || 'Browser Session'}
				</span>
				<span
					class="shrink-0 font-medium tabular-nums {s.isCurrent ? 'text-indigo-400' : ''}"
					style={s.isCurrent ? '' : 'color: var(--text-muted);'}
				>
					{s.isCurrent ? 'Current session' : s.maskedIp || 'Active'}
				</span>
			</div>
		{/each}

		{#if sessions.length > 1}
			<div class="flex justify-end py-3.5">
				<button
					type="button"
					onclick={handleRevokeOtherSessions}
					class="text-[12.5px] font-medium text-rose-500 hover:underline dark:text-rose-400"
				>
					Sign out {sessions.length - 1} other session{sessions.length - 1 === 1 ? '' : 's'}
				</button>
			</div>
		{/if}
	</SettingSection>
</div>
