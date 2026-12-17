import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import PageHeader from '#lib/components/layout/PageHeader.svelte';
import TaskInspectorDrawer from './TaskInspectorDrawer.svelte';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';
import { FOCUSFLOW_CTX_KEY, type FocusFlowContext } from '#lib/stores/context.ts';

function buildContext(nowMs: number, userName = 'Saswat Ranjan'): FocusFlowContext {
	const clock = new ClockStore();
	clock.nowMs = nowMs;
	const preferences = new PreferencesStore({
		theme: 'dark',
		timezone: 'Asia/Kolkata',
		timezoneMode: 'manual',
		soundEnabled: false,
		notificationEmail: 'saswat@example.com',
		notificationEmailVerified: true,
		defaultChannels: { webPush: true, email: true },
		defaultReminderOffsetMinutes: 15
	});
	const tasks = new TasksStore({ initialTasks: [], userId: 'u1', clock, prefs: preferences });
	const notifications = new NotificationsStore({ prefs: preferences, tasks });
	return { clock, preferences, tasks, notifications, userName };
}

describe('PageHeader greeting & TaskInspectorDrawer modal', () => {
	it('renders timezone-accurate Good morning/afternoon greeting with first name', async () => {
		const morningMs = Date.parse('2026-12-17T04:00:00.000Z'); // 09:30 IST
		const ctx = buildContext(morningMs, 'Saswat Ranjan');
		await render(PageHeader, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByRole('heading', { name: 'Good morning, Saswat' })).toBeVisible();
	});

	it('creates a task with title and description from the modal', async () => {
		const ctx = buildContext(Date.parse('2026-12-17T08:00:00.000Z'));
		const createSpy = vi.spyOn(ctx.tasks, 'createTask').mockResolvedValue(null);
		ctx.tasks.openInspector(null, 'week', '2026-12-19', '');

		await render(TaskInspectorDrawer, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByRole('heading', { name: 'Create Task' })).toBeVisible();
		await page.getByLabelText('Task Title').fill('Complete quarterly roadmap');
		await page
			.getByLabelText('Task Description')
			.fill('Break down milestones and assign deadlines');
		await page.getByRole('button', { name: 'Create Task' }).click();

		expect(createSpy).toHaveBeenCalledTimes(1);
		const payload = createSpy.mock.calls[0]?.[0];
		expect(payload?.title).toBe('Complete quarterly roadmap');
		expect(payload?.description).toBe('Break down milestones and assign deadlines');
		expect(payload?.horizon).toBe('week');
	});

	it('closes the open task modal when browser/mobile Back button fires popstate', async () => {
		const ctx = buildContext(Date.parse('2026-12-17T08:00:00.000Z'));
		ctx.tasks.openInspector(null, 'today', '2026-12-17', '');

		await render(TaskInspectorDrawer, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByRole('heading', { name: 'Create Task' })).toBeVisible();

		window.history.back();

		await expect
			.element(page.getByRole('heading', { name: 'Create Task' }))
			.not.toBeInTheDocument();
		expect(ctx.tasks.inspectorOpen).toBe(false);
	});
});
