import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockStore } from './clock.svelte.ts';
import { NotificationsStore } from './notifications.svelte.ts';
import { PreferencesStore } from './preferences.svelte.ts';
import { TasksStore } from './tasks.svelte.ts';
import type { TaskDto } from '#lib/domain/task.ts';

class MockEventSource {
	static instances: MockEventSource[] = [];
	onopen: (() => void) | null = null;
	onerror: (() => void) | null = null;
	closed = false;
	constructor(public readonly url: string) {
		MockEventSource.instances.push(this);
	}
	addEventListener() {}
	close() {
		this.closed = true;
	}
}

function buildStores(initialTasks: TaskDto[] = []) {
	const clock = new ClockStore();
	const preferences = new PreferencesStore({
		theme: 'dark',
		timezone: 'UTC',
		timezoneMode: 'manual',
		soundEnabled: false,
		notificationEmail: 'user@example.com',
		notificationEmailVerified: true,
		defaultChannels: { webPush: true, email: true },
		defaultReminderOffsetMinutes: 15
	});
	const tasks = new TasksStore({ initialTasks, userId: 'u1', clock, prefs: preferences });
	const notifications = new NotificationsStore({ prefs: preferences, tasks });
	return { clock, preferences, tasks, notifications };
}

describe('NotificationsStore safeguards', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('dispatches POST /api/notifications/test strictly once even if clicked repeatedly while push permission is pending', async () => {
		const { notifications } = buildStores();

		let resolvePermission!: (status: NotificationPermission) => void;
		const enableSpy = vi.spyOn(notifications, 'enablePush').mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					resolvePermission = () => resolve();
				})
		);

		let testCallCount = 0;
		vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.includes('/api/notifications/test')) {
				testCallCount += 1;
				return Promise.resolve(
					new Response(
						JSON.stringify({
							ok: true,
							log: {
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
								createdAt: new Date().toISOString()
							}
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } }
					)
				);
			}
			return Promise.resolve(new Response('{}', { status: 200 }));
		});

		notifications.pushStatus = 'default';

		// Simulate rapid double click while permission prompt is awaiting user decision
		const first = notifications.triggerTest5sAlert();
		const second = notifications.triggerTest5sAlert();

		expect(enableSpy).toHaveBeenCalledTimes(1);
		resolvePermission('granted');
		await Promise.all([first, second]);

		// Advance 20 seconds -> must fire test endpoint strictly once, never every second forever
		await vi.advanceTimersByTimeAsync(20_000);

		expect(testCallCount).toBe(1);
		notifications.stop();
	});

	it('does not spam POST /api/notifications {action: tick} every 4s endlessly for the same due reminder', async () => {
		const pastTriggerIso = new Date(Date.now() - 60_000).toISOString();
		const taskWithDueReminder: TaskDto = {
			id: 't1',
			userId: 'u1',
			title: 'Past reminder task',
			description: '',
			status: 'not_started',
			priority: 'medium',
			horizon: 'today',
			scheduledAt: null,
			deadlineAt: pastTriggerIso,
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
			reminders: [
				{
					id: 'r1',
					triggerAt: pastTriggerIso,
					offsetMinutes: 0,
					channels: { webPush: true, email: true },
					status: 'pending',
					webPushState: 'pending',
					emailState: 'pending',
					sentAt: null
				}
			],
			version: 1,
			deletedAt: null,
			createdAt: pastTriggerIso,
			updatedAt: pastTriggerIso
		};

		const { notifications } = buildStores([taskWithDueReminder]);
		let tickCount = 0;
		vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/api/notifications') && init?.method === 'POST') {
				tickCount += 1;
				return Promise.resolve(
					new Response(
						JSON.stringify({
							ok: true,
							claimed: 1,
							sent: 1,
							processedReminderIds: ['r1']
						}),
						{ status: 200, headers: { 'Content-Type': 'application/json' } }
					)
				);
			}
			return Promise.resolve(
				new Response(JSON.stringify({ logs: [], devices: [] }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' }
				})
			);
		});

		notifications.start();
		await vi.advanceTimersByTimeAsync(45_000);
		notifications.stop();

		expect(tickCount).toBe(1);
	});

	it('closes failing EventSource immediately and caps reconnects instead of infinite looping', async () => {
		MockEventSource.instances = [];
		vi.stubGlobal('EventSource', MockEventSource);
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify({ logs: [], unreadCount: 0, devices: [] }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' }
			})
		);

		const { notifications } = buildStores();
		notifications.start();

		expect(MockEventSource.instances).toHaveLength(1);

		// Simulate 10 server drops/timeouts (e.g. Vercel serverless close or 429) across 15 minutes
		for (let i = 0; i < 10; i += 1) {
			const latest = MockEventSource.instances.at(-1);
			if (latest && !latest.closed) {
				latest.onerror?.();
				expect(latest.closed).toBe(true);
			}
			await vi.advanceTimersByTimeAsync(120_000);
		}

		// 1 initial + max 5 exponential backoff attempts = 6 total, never infinite
		expect(MockEventSource.instances.length).toBeLessThanOrEqual(6);
		notifications.stop();
	});

	it('stops timers and SSE immediately on 401 unauthorized response', async () => {
		let logsCalls = 0;
		vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url === '/api/notifications') {
				logsCalls += 1;
				return Promise.resolve(
					new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })
				);
			}
			return Promise.resolve(new Response('{}', { status: 401 }));
		});

		const { notifications } = buildStores();
		notifications.start();
		await vi.advanceTimersByTimeAsync(60_000);

		expect(logsCalls).toBe(1);
	});

	it('syncs an unsynced granted device before dispatching Test 5s Alert', async () => {
		const { notifications } = buildStores();
		notifications.pushStatus = 'granted';
		notifications.currentDeviceSynced = false;

		const enableSpy = vi.spyOn(notifications, 'enablePush').mockImplementation(() => {
			notifications.currentDeviceSynced = true;
			return Promise.resolve();
		});
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { 'Content-Type': 'application/json' }
			})
		);

		await notifications.triggerTest5sAlert();
		expect(enableSpy).toHaveBeenCalledTimes(1);
		notifications.stop();
	});
});
