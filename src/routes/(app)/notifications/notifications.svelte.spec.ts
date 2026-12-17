import '../../layout.css';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';
import { FOCUSFLOW_CTX_KEY, type FocusFlowContext } from '#lib/stores/context.ts';
import NotificationsPage from './+page.svelte';

describe('Notifications +page.svelte clean minimal design', () => {
	afterEach(async () => {
		vi.restoreAllMocks();
		await page.viewport(1280, 800);
	});

	it('renders flat hairline-divided logs without punchy colored pill clutter on 375px mobile', async () => {
		document.documentElement.classList.add('dark');
		await page.viewport(375, 906);
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(
				JSON.stringify({
					unreadCount: 0,
					logs: [
						{
							id: 'log-1',
							taskId: 'test-alert',
							reminderId: 'test-1',
							taskTitle: 'FocusFlow Test Alert',
							recipientEmail: 'user@example.com',
							webPushStatus: 'sent',
							webPushDeliveredCount: 1,
							emailStatus: 'sent',
							errorSummary: null,
							readAt: null,
							createdAt: '2026-12-17T09:20:00.000Z'
						},
						{
							id: 'log-2',
							taskId: 'test-alert',
							reminderId: 'test-2',
							taskTitle: 'FocusFlow Test Alert',
							recipientEmail: 'user@example.com',
							webPushStatus: 'sent',
							webPushDeliveredCount: 1,
							emailStatus: 'sent',
							errorSummary: null,
							readAt: null,
							createdAt: '2026-12-17T09:15:00.000Z'
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			)
		);

		const clock = new ClockStore();
		const preferences = new PreferencesStore({
			theme: 'dark',
			timezone: 'Asia/Kolkata',
			timezoneMode: 'manual',
			soundEnabled: true,
			notificationEmail: 'user@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		});
		const tasks = new TasksStore({ initialTasks: [], userId: 'u1', clock, prefs: preferences });
		const notifications = new NotificationsStore({ prefs: preferences, tasks });

		const ctx: FocusFlowContext = {
			clock,
			preferences,
			tasks,
			notifications,
			userName: 'Saswat'
		};

		await render(NotificationsPage, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByText('FocusFlow Test Alert').first()).toBeVisible();
		expect(document.querySelector('[data-log-feed]')?.textContent).not.toContain('Push sent');
		expect(document.querySelector('[data-log-feed]')?.textContent).not.toContain('Email sent');

		const styleAudit = await vi.waitFor(() => {
			const secondRow = document.querySelector('[data-log-feed] > div:nth-child(2)');
			if (!secondRow) throw new Error('Rows not mounted');
			const dividerBorderTop = getComputedStyle(secondRow).borderTopColor;
			const overflow = document.documentElement.scrollWidth > window.innerWidth;
			const logPillCount = document.querySelectorAll(
				'[data-log-feed] [class*="bg-indigo"], [data-log-feed] [class*="bg-emerald"], [data-log-feed] [class*="bg-rose"]'
			).length;
			return { dividerBorderTop, overflow, logPillCount };
		});

		expect(styleAudit.overflow).toBe(false);
		expect(styleAudit.logPillCount).toBe(0);
		// Must be subtle dark hairline, never stark rgb(255, 255, 255)
		expect(styleAudit.dividerBorderTop).not.toBe('rgb(255, 255, 255)');
	});
});
