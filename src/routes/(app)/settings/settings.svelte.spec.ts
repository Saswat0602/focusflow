import '../../layout.css';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { PwaInstallStore } from '#lib/stores/install.svelte.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';
import { FOCUSFLOW_CTX_KEY, type FocusFlowContext } from '#lib/stores/context.ts';
import type { PageProps } from './$types';
import SettingsPage from './+page.svelte';

describe('Settings +page.svelte', () => {
	afterEach(async () => {
		vi.restoreAllMocks();
		await page.viewport(1280, 800);
	});

	it('fetches /api/account/sessions exactly once without looping and renders Install button', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('/api/account/sessions')) {
				return Promise.resolve(
					new Response(
						JSON.stringify({
							sessions: [{ id: 's1', userAgent: 'Chrome Linux', isCurrent: true, maskedIp: null }],
							googleAccount: {
								connected: true,
								hasRefreshToken: true,
								accessTokenExpiresAt: null
							}
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } }
					)
				);
			}
			return Promise.resolve(new Response('{}', { status: 200 }));
		});

		const clock = new ClockStore();
		const preferences = new PreferencesStore({
			theme: 'dark',
			timezone: 'Asia/Kolkata',
			timezoneMode: 'auto',
			soundEnabled: true,
			notificationEmail: 'saswat@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		});
		const tasks = new TasksStore({ initialTasks: [], userId: 'u1', clock, prefs: preferences });
		const notifications = new NotificationsStore({ prefs: preferences, tasks });
		const install = new PwaInstallStore();

		const ctx: FocusFlowContext = {
			clock,
			preferences,
			tasks,
			notifications,
			install,
			userName: 'Saswat Ranjan'
		};

		const prefsSnapshot = {
			theme: 'dark' as const,
			timezone: 'Asia/Kolkata',
			timezoneMode: 'auto' as const,
			soundEnabled: true,
			notificationEmail: 'saswat@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		};

		const dataProp: PageProps['data'] = {
			user: { id: 'u1', name: 'Saswat Ranjan', email: 'saswat@example.com', image: null },
			dbUnavailable: false,
			initialTasks: [],
			initialPreferences: prefsSnapshot,
			prefs: {
				...prefsSnapshot,
				pendingEmail: null
			}
		};

		await render(SettingsPage, {
			props: { data: dataProp, params: {}, form: null },
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByText('Encrypted & Active')).toBeVisible();
		await expect.element(page.getByRole('button', { name: /Install FocusFlow/i })).toBeVisible();

		// Wait briefly and confirm /api/account/sessions was never polled repeatedly
		await new Promise((r) => setTimeout(r, 150));
		const sessionCalls = fetchSpy.mock.calls.filter(([input]) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			return url.includes('/api/account/sessions');
		});
		expect(sessionCalls).toHaveLength(1);
	});

	it('renders cleanly on 320px mobile viewport without Time & Schedule fields and with compact controls', async () => {
		await page.viewport(320, 906);
		vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('/api/account/sessions')) {
				return Promise.resolve(
					new Response(
						JSON.stringify({
							sessions: [
								{
									id: 's1',
									userAgent:
										'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
									isCurrent: true,
									maskedIp: null
								},
								{
									id: 's2',
									userAgent:
										'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
									isCurrent: false,
									maskedIp: '103.42.*.*'
								}
							],
							googleAccount: {
								connected: true,
								hasRefreshToken: true,
								accessTokenExpiresAt: null
							}
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } }
					)
				);
			}
			return Promise.resolve(new Response('{}', { status: 200 }));
		});

		const clock = new ClockStore();
		const preferences = new PreferencesStore({
			theme: 'dark',
			timezone: 'Asia/Kolkata',
			timezoneMode: 'manual',
			soundEnabled: true,
			notificationEmail: 'saswat@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		});
		const tasks = new TasksStore({ initialTasks: [], userId: 'u1', clock, prefs: preferences });
		const notifications = new NotificationsStore({ prefs: preferences, tasks });
		const install = new PwaInstallStore();

		const ctx: FocusFlowContext = {
			clock,
			preferences,
			tasks,
			notifications,
			install,
			userName: 'Saswat Ranjan'
		};

		const prefsSnapshot = {
			theme: 'dark' as const,
			timezone: 'Asia/Kolkata',
			timezoneMode: 'manual' as const,
			soundEnabled: true,
			notificationEmail: 'saswat@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		};

		await render(SettingsPage, {
			props: {
				data: {
					user: { id: 'u1', name: 'Saswat Ranjan', email: 'saswat@example.com', image: null },
					dbUnavailable: false,
					initialTasks: [],
					initialPreferences: prefsSnapshot,
					prefs: {
						...prefsSnapshot,
						pendingEmail: 'alerts@example.com'
					}
				},
				params: {},
				form: null
			},
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByText('Chrome · Android')).toBeVisible();
		await expect.element(page.getByText('Chrome · Linux')).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Save Preferences' })).toBeVisible();

		expect(document.body.textContent).not.toContain('Time & Schedule');
		expect(document.body.textContent).not.toContain('Active timezone');

		const layoutCheck = await vi.waitFor(() => {
			const overflow = document.documentElement.scrollWidth > window.innerWidth;
			const saveBtn = document.querySelector('button[type="submit"]');
			const saveRect = saveBtn?.getBoundingClientRect();
			const selectEl = document.querySelector('select#pref-offset');
			const selectRect = selectEl?.getBoundingClientRect();
			if (!saveRect || !selectRect) throw new Error('Controls not mounted');
			return {
				overflow,
				scrollWidth: document.documentElement.scrollWidth,
				innerWidth: window.innerWidth,
				saveWidth: saveRect.width,
				saveHeight: saveRect.height,
				saveRight: saveRect.right,
				selectHeight: selectRect.height,
				selectRight: selectRect.right
			};
		});

		expect(layoutCheck.overflow).toBe(false);
		expect(layoutCheck.saveHeight).toBeLessThanOrEqual(42);
		expect(layoutCheck.saveWidth).toBeLessThan(260);
		expect(layoutCheck.selectHeight).toBeGreaterThanOrEqual(34);
		expect(layoutCheck.saveRight).toBeLessThanOrEqual(320);
		expect(layoutCheck.selectRight).toBeLessThanOrEqual(320);

		await page.getByRole('button', { name: 'Sign out' }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Sign out of FocusFlow?' }))
			.toBeVisible();
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect
			.element(page.getByRole('heading', { name: 'Sign out of FocusFlow?' }))
			.not.toBeInTheDocument();
	});
});
