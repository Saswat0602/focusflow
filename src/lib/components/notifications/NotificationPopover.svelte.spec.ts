import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ToastStack from '#lib/components/tasks/ToastStack.svelte';
import { FOCUSFLOW_CTX_KEY } from '#lib/stores/context.ts';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';

describe('ToastStack and NotificationsStore alerts', () => {
	it('renders incoming alert toast with Mark Done and Snooze 10m actions', async () => {
		const clock = new ClockStore();
		const preferences = new PreferencesStore({
			theme: 'dark',
			timezone: 'UTC',
			timezoneMode: 'auto',
			soundEnabled: false,
			notificationEmail: 'user@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		});
		const tasks = new TasksStore({ initialTasks: [], clock, prefs: preferences });
		const notifications = new NotificationsStore({ prefs: preferences, tasks });

		const snoozeSpy = vi.spyOn(tasks, 'snoozeTask').mockResolvedValue();

		notifications.handleIncomingLog({
			id: 'log-1',
			taskId: '11111111-1111-4111-8111-111111111111',
			reminderId: 'rem-1',
			taskTitle: 'Submit weekly report',
			recipientEmail: 'user@example.com',
			webPushStatus: 'sent',
			webPushDeliveredCount: 1,
			emailStatus: 'sent',
			errorSummary: null,
			readAt: null,
			createdAt: '2026-12-17T12:00:00.000Z'
		});

		await render(ToastStack, {
			context: new Map([[FOCUSFLOW_CTX_KEY, { clock, preferences, tasks, notifications }]])
		});

		await expect.element(page.getByText('Submit weekly report')).toBeInTheDocument();
		await expect
			.element(page.getByText('Web Push Sent · Email Dispatched (user@example.com)'))
			.toBeInTheDocument();

		await page.getByRole('button', { name: 'Snooze 10m' }).click();
		expect(snoozeSpy).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', 10);
	});
});
