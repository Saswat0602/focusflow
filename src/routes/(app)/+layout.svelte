<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import MobileInstallPrompt from '#lib/components/layout/MobileInstallPrompt.svelte';
	import SignOutConfirmModal from '#lib/components/layout/SignOutConfirmModal.svelte';
	import SyncConflictBanner from '#lib/components/tasks/SyncConflictBanner.svelte';
	import TaskInspectorDrawer from '#lib/components/tasks/TaskInspectorDrawer.svelte';
	import ToastStack from '#lib/components/tasks/ToastStack.svelte';
	import { ClockStore } from '#lib/stores/clock.svelte.ts';
	import { setFocusFlowContext } from '#lib/stores/context.ts';
	import { PwaInstallStore } from '#lib/stores/install.svelte.ts';
	import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
	import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
	import { TasksStore } from '#lib/stores/tasks.svelte.ts';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import {
		Bell,
		Calendar,
		CalendarDays,
		LayoutGrid,
		LogOut,
		Moon,
		Plus,
		Settings,
		Sun
	} from '@lucide/svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const clock = new ClockStore();
	// svelte-ignore state_referenced_locally
	const preferences = new PreferencesStore(data.initialPreferences);
	// svelte-ignore state_referenced_locally
	const tasks = new TasksStore({
		initialTasks: data.initialTasks,
		dbUnavailable: data.dbUnavailable,
		userId: data.user.id,
		clock,
		prefs: preferences
	});
	const notifications = new NotificationsStore({ prefs: preferences, tasks });
	const install = new PwaInstallStore();

	setFocusFlowContext({
		clock,
		preferences,
		tasks,
		notifications,
		install,
		requestSignOut: () => {
			signOutConfirmOpen = true;
		},
		get userName() {
			return data.user.name;
		}
	});

	onMount(() => {
		clock.start();
		preferences.syncDetectedTimezone();
		notifications.start();
		install.start();
		void tasks.startOfflineSync(data.user.id);
		return () => {
			clock.stop();
			notifications.stop();
			install.stop();
			tasks.stopOfflineSync();
		};
	});

	$effect(() => {
		preferences.applyThemeToDom();
	});

	$effect(() => {
		const nextTasks = data.initialTasks;
		const nextDbUnavailable = data.dbUnavailable;
		untrack(() => {
			void tasks.applyServerTasks(nextTasks, nextDbUnavailable);
		});
	});

	const currentPath = $derived(page.url.pathname);
	const overviewActiveCount = $derived(
		new Set([
			...tasks.buckets.today.filter((t) => t.status !== 'completed').map((t) => t.id),
			...tasks.buckets.week.filter((t) => t.status !== 'completed').map((t) => t.id),
			...tasks.buckets.month.filter((t) => t.status !== 'completed').map((t) => t.id)
		]).size
	);
	const todayActiveCount = $derived(tasks.buckets.metrics.today.active);
	const weekActiveCount = $derived(tasks.buckets.metrics.week.active);
	const monthActiveCount = $derived(tasks.buckets.metrics.month.active);

	let signOutConfirmOpen = $state(false);

	function handleToggleTheme() {
		preferences.toggleTheme();
		void fetch('/api/preferences', {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ theme: preferences.theme })
		}).catch(() => undefined);
	}

	function handleSignOutClick() {
		signOutConfirmOpen = true;
	}

	function handleGlobalKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			tasks.closeInspector();
			notifications.closePopover();
			return;
		}
		const activeEl = document.activeElement;
		const tag = activeEl?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

		if (e.key.toLowerCase() === 'n') {
			e.preventDefault();
			const defaultHorizon =
				currentPath === '/week' ? 'week' : currentPath === '/month' ? 'month' : 'today';
			tasks.openInspector(null, defaultHorizon);
		} else if (e.key === '/') {
			e.preventDefault();
			if (currentPath !== '/') {
				void goto(resolve('/(app)'));
			}
			setTimeout(() => {
				const el = document.getElementById('focusflow-search');
				if (el instanceof HTMLInputElement) el.focus();
			}, 30);
		} else if (e.key === '1') {
			void goto(resolve('/(app)'));
		} else if (e.key === '2') {
			void goto(resolve('/(app)/today'));
		} else if (e.key === '3') {
			void goto(resolve('/(app)/week'));
		} else if (e.key === '4') {
			void goto(resolve('/(app)/month'));
		}
	}
</script>

<svelte:window onkeydown={handleGlobalKeyDown} />

<div class="flex min-h-dvh w-full overflow-x-clip">
	<!-- Desktop Left Sidebar (248px) -->
	<aside
		class="hairline-r fixed inset-y-0 left-0 z-30 hidden w-[248px] shrink-0 select-none md:flex md:flex-col"
		style="background-color: var(--bg-sidebar);"
	>
		<div class="flex items-center gap-2.5 px-5 pt-6 pb-4">
			<img src={favicon} alt="FocusFlow icon" class="h-6 w-6 rounded-[7px] shadow-sm" />
			<span class="text-[15px] font-semibold tracking-[-0.02em]">FocusFlow</span>
		</div>

		<div class="px-3.5 pb-4">
			<button
				type="button"
				onclick={() =>
					tasks.openInspector(
						null,
						currentPath === '/week' ? 'week' : currentPath === '/month' ? 'month' : 'today'
					)}
				class="flex w-full items-center justify-between rounded-lg bg-indigo-600 px-3 py-2 text-[13px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-500"
			>
				<span class="flex items-center gap-2">
					<Plus class="h-4 w-4" />
					<span>New Task</span>
				</span>
				<kbd class="rounded bg-white/15 px-1.5 py-0.5 text-[10.5px] font-medium text-white/90">
					N
				</kbd>
			</button>
		</div>

		<nav class="flex-1 space-y-0.5 px-3" aria-label="Primary Navigation">
			<a
				href={resolve('/(app)')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<LayoutGrid class="h-4 w-4" />
					<span>Overview</span>
				</span>
				<span class="text-[11.5px] tabular-nums" style="color: var(--text-muted);">
					{overviewActiveCount}
				</span>
			</a>

			<a
				href={resolve('/(app)/today')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/today'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/today'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<Sun class="h-4 w-4" />
					<span>Today</span>
				</span>
				<span class="text-[11.5px] tabular-nums" style="color: var(--text-muted);">
					{todayActiveCount}
				</span>
			</a>

			<a
				href={resolve('/(app)/week')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/week'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/week'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<CalendarDays class="h-4 w-4" />
					<span>This Week</span>
				</span>
				<span class="text-[11.5px] tabular-nums" style="color: var(--text-muted);">
					{weekActiveCount}
				</span>
			</a>

			<a
				href={resolve('/(app)/month')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/month'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/month'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<Calendar class="h-4 w-4" />
					<span>This Month</span>
				</span>
				<span class="text-[11.5px] tabular-nums" style="color: var(--text-muted);">
					{monthActiveCount}
				</span>
			</a>

			<a
				href={resolve('/(app)/notifications')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/notifications'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/notifications'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<Bell class="h-4 w-4" />
					<span>Notifications</span>
				</span>
				{#if notifications.unreadCount > 0}
					<span
						class="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10.5px] font-semibold text-white tabular-nums"
					>
						{notifications.unreadCount}
					</span>
				{/if}
			</a>

			<a
				href={resolve('/(app)/settings')}
				class="flex w-full touch-manipulation items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium"
				style="background-color: {currentPath === '/settings'
					? 'var(--accent-soft)'
					: 'transparent'}; color: {currentPath === '/settings'
					? 'var(--accent)'
					: 'var(--text-secondary)'};"
			>
				<span class="flex items-center gap-2.5">
					<Settings class="h-4 w-4" />
					<span>Settings</span>
				</span>
			</a>
		</nav>

		<!-- Sidebar Footer -->
		<div class="hairline-t space-y-2.5 p-3.5">
			<a
				href={resolve('/(app)/notifications')}
				class="surface-card block w-full rounded-lg p-2.5 text-left transition-colors hover:border-indigo-500/40"
			>
				<div class="mb-1 flex items-center justify-between">
					<span class="flex items-center gap-1.5 text-[11.5px] font-medium">
						<span
							class="h-1.5 w-1.5 rounded-full {notifications.pushStatus === 'granted'
								? 'bg-emerald-500'
								: notifications.pushStatus === 'denied'
									? 'bg-rose-500'
									: 'bg-amber-500'}"
						></span>
						<span>
							{notifications.pushStatus === 'granted' &&
							notifications.devices.length > 0 &&
							notifications.currentDeviceSynced
								? 'Web Push Active'
								: notifications.pushStatus === 'granted'
									? 'Sync Device Push'
									: notifications.pushStatus === 'denied'
										? 'Push Blocked'
										: 'Enable Push'}
						</span>
					</span>
					<div class="relative">
						<Bell class="h-3.5 w-3.5" style="color: var(--text-muted);" />
						{#if notifications.unreadCount > 0}
							<span class="absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-indigo-500"
							></span>
						{/if}
					</div>
				</div>
				<div class="truncate text-[11.5px]" style="color: var(--text-secondary);">
					{preferences.notificationEmail}
				</div>
			</a>

			<div class="flex items-center justify-between px-1">
				<span class="text-[11.5px]" style="color: var(--text-muted);">Appearance</span>
				<button
					type="button"
					onclick={handleToggleTheme}
					class="rounded-md p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					title="Toggle Light/Dark Mode"
					aria-label="Toggle Light/Dark Mode"
				>
					{#if preferences.theme === 'dark'}
						<Sun class="h-4 w-4" />
					{:else}
						<Moon class="h-4 w-4" />
					{/if}
				</button>
			</div>

			<div class="hairline-t flex items-center justify-between pt-2">
				<div class="flex min-w-0 items-center gap-2">
					{#if data.user.image}
						<img src={data.user.image} alt="" class="h-6 w-6 shrink-0 rounded-full object-cover" />
					{/if}
					<span class="truncate text-[12px] font-medium" style="color: var(--text-secondary);">
						{data.user.name}
					</span>
				</div>
				<button
					type="button"
					onclick={handleSignOutClick}
					class="rounded-md p-1.5 transition-colors hover:bg-black/5 dark:hover:bg-white/5"
					style="color: var(--text-muted);"
					title="Sign out"
					aria-label="Sign out"
				>
					<LogOut class="h-3.5 w-3.5" />
				</button>
			</div>
		</div>
	</aside>

	<!-- Main Workspace -->
	<div class="flex min-h-dvh min-w-0 flex-1 flex-col pb-24 md:ml-[248px] md:pb-0">
		<!-- Mobile Sticky Top Bar -->
		<header
			class="hairline-b pt-safe sticky top-0 z-20 flex min-h-[64px] items-center justify-between gap-2 px-3 py-2.5 backdrop-blur-md sm:px-4 md:hidden"
			style="background-color: color-mix(in srgb, var(--bg-canvas) 92%, transparent);"
		>
			<a href={resolve('/(app)')} class="flex min-w-0 items-center gap-2">
				<img src={favicon} alt="FocusFlow icon" class="h-8 w-8 shrink-0 rounded-[9px] shadow-sm" />
				<span class="truncate text-[16.5px] font-semibold tracking-[-0.02em]">FocusFlow</span>
			</a>
			<div class="flex shrink-0 items-center gap-0.5 sm:gap-1">
				<button
					type="button"
					onclick={() =>
						tasks.openInspector(
							null,
							currentPath === '/week' ? 'week' : currentPath === '/month' ? 'month' : 'today'
						)}
					class="inline-flex h-10 w-10 items-center justify-center rounded-xl text-indigo-500 hover:bg-indigo-500/10 sm:h-11 sm:w-11"
					aria-label="New Task"
				>
					<Plus class="h-6 w-6" />
				</button>
				<a
					href={resolve('/(app)/notifications')}
					class="relative inline-flex h-10 w-10 items-center justify-center rounded-xl hover:bg-black/5 sm:h-11 sm:w-11 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Notifications"
				>
					<Bell class="h-6 w-6" />
					{#if notifications.unreadCount > 0}
						<span class="absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-indigo-500"></span>
					{/if}
				</a>
				<a
					href={resolve('/(app)/settings')}
					class="inline-flex h-10 w-10 items-center justify-center rounded-xl hover:bg-black/5 sm:h-11 sm:w-11 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Settings"
				>
					<Settings class="h-6 w-6" />
				</a>
				<button
					type="button"
					onclick={handleToggleTheme}
					class="inline-flex h-10 w-10 items-center justify-center rounded-xl hover:bg-black/5 sm:h-11 sm:w-11 dark:hover:bg-white/5"
					style="color: var(--text-secondary);"
					aria-label="Toggle Theme"
				>
					{#if preferences.theme === 'dark'}
						<Sun class="h-6 w-6" />
					{:else}
						<Moon class="h-6 w-6" />
					{/if}
				</button>
			</div>
		</header>

		<SyncConflictBanner />

		<main class="mx-auto w-full max-w-[1120px] min-w-0 flex-1 px-4 py-6 sm:px-6 md:px-8 md:py-7">
			{@render children()}
		</main>
	</div>
</div>

<!-- Mobile Fixed Bottom Tab Bar (Notifications/Alerts lives in the sticky header) -->
<nav
	class="hairline-t pb-safe fixed inset-x-0 bottom-0 z-30 grid min-h-[64px] grid-cols-4 pt-1.5 backdrop-blur-md md:hidden"
	style="background-color: color-mix(in srgb, var(--bg-canvas) 95%, transparent);"
	aria-label="Mobile Navigation"
>
	<a
		href={resolve('/(app)')}
		class="flex min-h-12 flex-col items-center justify-center gap-1 text-[11.5px] font-medium"
		style="color: {currentPath === '/' ? 'var(--accent)' : 'var(--text-muted)'};"
	>
		<LayoutGrid class="h-5 w-5" />
		<span>Overview</span>
	</a>
	<a
		href={resolve('/(app)/today')}
		class="flex min-h-[48px] flex-col items-center justify-center gap-1 text-[11.5px] font-medium"
		style="color: {currentPath === '/today' ? 'var(--accent)' : 'var(--text-muted)'};"
	>
		<Sun class="h-5 w-5" />
		<span>Today</span>
	</a>
	<a
		href={resolve('/(app)/week')}
		class="flex min-h-[48px] flex-col items-center justify-center gap-1 text-[11.5px] font-medium"
		style="color: {currentPath === '/week' ? 'var(--accent)' : 'var(--text-muted)'};"
	>
		<CalendarDays class="h-5 w-5" />
		<span>Week</span>
	</a>
	<a
		href={resolve('/(app)/month')}
		class="flex min-h-[48px] flex-col items-center justify-center gap-1 text-[11.5px] font-medium"
		style="color: {currentPath === '/month' ? 'var(--accent)' : 'var(--text-muted)'};"
	>
		<Calendar class="h-5 w-5" />
		<span>Month</span>
	</a>
</nav>

<MobileInstallPrompt />
<TaskInspectorDrawer />
<SignOutConfirmModal open={signOutConfirmOpen} onClose={() => (signOutConfirmOpen = false)} />
<ToastStack />
