import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
	OfflineQueueCoordinator,
	ensureActiveUserPartition,
	wipeAllFocusFlowIdb
} from '#lib/client/offline-queue.ts';
import type { TaskDto } from '#lib/domain/task.ts';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';
import { FOCUSFLOW_CTX_KEY, type FocusFlowContext } from '#lib/stores/context.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import SyncConflictBanner from './SyncConflictBanner.svelte';

function makeTask(id: string, title: string): TaskDto {
	const now = '2026-12-17T10:00:00.000Z';
	return {
		id,
		userId: 'user-a',
		title,
		description: '',
		status: 'not_started',
		priority: 'medium',
		horizon: 'today',
		scheduledAt: null,
		deadlineAt: '2026-12-17T18:00:00.000Z',
		estimatedMinutes: 30,
		startedAt: null,
		activeRunStartedAt: null,
		loggedSeconds: 0,
		completedAt: null,
		repeat: 'none',
		repeatSeriesId: null,
		repeatSourceId: null,
		spawnedNextTaskId: null,
		recurrenceAnchor: null,
		channels: { webPush: true, email: true },
		reminders: [],
		version: 2,
		deletedAt: null,
		createdAt: now,
		updatedAt: now
	};
}

describe('SyncConflictBanner & real IndexedDB partitioning', () => {
	it('wipes prior user IndexedDB partition when account switches in Chromium', async () => {
		await wipeAllFocusFlowIdb();
		await ensureActiveUserPartition('user-alpha');
		const alphaQueue = new OfflineQueueCoordinator({ userId: 'user-alpha' });
		await alphaQueue.saveCachedTasks([makeTask('t1', 'Alpha secret task')]);
		expect(await alphaQueue.loadCachedTasks()).toHaveLength(1);

		await ensureActiveUserPartition('user-beta');
		const checkAlphaAgain = new OfflineQueueCoordinator({ userId: 'user-alpha' });
		expect(await checkAlphaAgain.loadCachedTasks()).toHaveLength(0);
		await wipeAllFocusFlowIdb();
	});

	it('renders conflict controls and invokes Use Server action cleanly', async () => {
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
		const task = makeTask('conflict-1', 'Remote Title');
		const tasks = new TasksStore({
			initialTasks: [{ ...task, title: 'Local Title', version: 1 }],
			userId: 'user-a',
			clock,
			prefs: preferences
		});
		tasks.conflicts = [
			{
				taskId: 'conflict-1',
				mutationId: 'm1',
				localPatch: { title: 'Local Title' },
				serverTask: task,
				reason: 'Updated on another device',
				fromQueue: false
			}
		];

		const resolveSpy = vi.spyOn(tasks, 'resolveConflictAcceptServer').mockResolvedValue();
		const ctx: FocusFlowContext = {
			clock,
			preferences,
			tasks,
			notifications: new NotificationsStore({ prefs: preferences, tasks })
		};

		await render(SyncConflictBanner, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByText(/Remote Title/)).toBeVisible();
		await page.getByRole('button', { name: 'Use Server' }).click();
		expect(resolveSpy).toHaveBeenCalledWith('conflict-1');
	});
});
