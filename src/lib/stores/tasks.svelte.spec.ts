import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TaskDto } from '#lib/domain/task.ts';
import { ClockStore } from './clock.svelte.ts';
import { PreferencesStore } from './preferences.svelte.ts';
import { TasksStore } from './tasks.svelte.ts';

function createSampleTask(overrides: Partial<TaskDto> = {}): TaskDto {
	const nowIso = '2026-12-18T10:00:00.000Z';
	return {
		id: 'task-1',
		userId: 'u1',
		title: 'Finish report',
		description: 'Send to manager',
		status: 'not_started',
		priority: 'medium',
		horizon: 'today',
		scheduledAt: null,
		deadlineAt: nowIso,
		estimatedMinutes: null,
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
		version: 1,
		deletedAt: null,
		createdAt: nowIso,
		updatedAt: nowIso,
		...overrides
	};
}

function buildTasksStore(initialTasks: TaskDto[]) {
	const clock = new ClockStore();
	const preferences = new PreferencesStore({
		theme: 'dark',
		timezone: 'UTC',
		timezoneMode: 'auto',
		soundEnabled: true,
		notificationEmail: 'user@example.com',
		notificationEmailVerified: true,
		defaultChannels: { webPush: true, email: true },
		defaultReminderOffsetMinutes: 15
	});
	return new TasksStore({ initialTasks, userId: 'u1', clock, prefs: preferences });
}

describe('TasksStore optimistic UI updates', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('updates task status to completed immediately before slow PATCH response resolves', async () => {
		const initial = createSampleTask();
		const store = buildTasksStore([initial]);

		let resolveFetch!: (res: Response) => void;
		vi.spyOn(globalThis, 'fetch').mockImplementation(
			() =>
				new Promise<Response>((resolve) => {
					resolveFetch = resolve;
				})
		);

		const pending = store.transitionStatus('task-1', 'completed');

		// Immediately reflected in UI state before server responds
		expect(store.items[0]?.status).toBe('completed');
		expect(store.items[0]?.completedAt).not.toBeNull();

		resolveFetch(
			new Response(
				JSON.stringify({
					task: {
						...initial,
						status: 'completed',
						version: 2,
						completedAt: '2026-12-18T11:00:00.000Z'
					},
					spawnedNextTask: null
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			)
		);
		await pending;

		expect(store.items[0]?.status).toBe('completed');
		expect(store.items[0]?.version).toBe(2);
	});

	it('rolls back optimistic status if the server rejects with 422', async () => {
		const initial = createSampleTask();
		const store = buildTasksStore([initial]);

		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify({ error: 'Invalid status' }), { status: 422 })
		);

		await store.transitionStatus('task-1', 'completed');

		expect(store.items[0]?.status).toBe('not_started');
		expect(store.items[0]?.version).toBe(1);
	});
});
