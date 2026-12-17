import { describe, expect, it, vi } from 'vitest';
import type { TaskDto } from '#lib/domain/task.ts';
import {
	OfflineQueueCoordinator,
	applyOptimisticUpdateToTask,
	buildOptimisticTaskFromCreate,
	createMemoryQueueBackend,
	getUserOfflineDbName
} from './offline-queue.ts';

function sampleTask(id: string, version = 1): TaskDto {
	const now = '2026-12-17T10:00:00.000Z';
	return {
		id,
		userId: 'user-a',
		title: `Task ${id}`,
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
		version,
		deletedAt: null,
		createdAt: now,
		updatedAt: now
	};
}

function urlOf(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input;
	if (input instanceof URL) return input.toString();
	return input.url;
}

function jsonBodyOf(init?: RequestInit): Record<string, unknown> {
	return typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
}

describe('OfflineQueueCoordinator', () => {
	it('partitions database names strictly by userId', () => {
		expect(getUserOfflineDbName('user-1')).not.toBe(getUserOfflineDbName('user-2'));
		expect(getUserOfflineDbName('a/b')).toBe('focusflow_offline_a%2Fb');
	});

	it('replays offline create and chained updates sequentially using returned server versions', async () => {
		const backend = createMemoryQueueBackend();
		const requests: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
		const taskId = '11111111-1111-4111-8111-111111111111';

		const fetchMock = vi.fn<typeof fetch>((input, init) => {
			const url = urlOf(input);
			const method = init?.method ?? 'GET';
			const body = jsonBodyOf(init);
			requests.push({ url, method, body });

			if (method === 'POST' && url === '/api/tasks') {
				return Promise.resolve(
					new Response(JSON.stringify({ task: sampleTask(taskId, 1) }), { status: 201 })
				);
			}
			if (method === 'PATCH' && url === `/api/tasks/${taskId}`) {
				const expected = Number(body.expectedVersion ?? 1);
				const updated = {
					...sampleTask(taskId, expected + 1),
					title: typeof body.title === 'string' ? body.title : `Task ${taskId}`,
					status: (body.status as TaskDto['status']) ?? 'in_progress'
				};
				return Promise.resolve(
					new Response(JSON.stringify({ task: updated, spawnedNextTask: null }), { status: 200 })
				);
			}
			return Promise.resolve(new Response('{}', { status: 500 }));
		});

		const queue = new OfflineQueueCoordinator({
			userId: 'user-a',
			backend,
			fetchFn: fetchMock
		});

		await queue.enqueueCreate({
			id: taskId,
			title: 'Offline Created Task',
			description: '',
			status: 'not_started',
			priority: 'high',
			horizon: 'today',
			scheduledAt: null,
			deadlineAt: null,
			estimatedMinutes: 25,
			repeat: 'none',
			channels: { webPush: true, email: true },
			reminders: [],
			idempotencyKey: 'idem-create-1'
		});
		await queue.enqueueUpdate(taskId, { title: 'Edited Offline', expectedVersion: 1 });
		await queue.enqueueUpdate(taskId, { status: 'in_progress', expectedVersion: 2 });

		const result = await queue.flush();
		expect(result.aborted).toBe(false);
		expect(result.syncedCount).toBe(3);
		expect(result.remainingCount).toBe(0);
		expect(result.conflicts).toHaveLength(0);
		expect(requests).toHaveLength(3);
		expect(requests[1]?.body.expectedVersion).toBe(1);
		expect(requests[2]?.body.expectedVersion).toBe(2);
	});

	it('isolates 409 conflicts per task without blocking unrelated tasks and rebases on Keep Mine', async () => {
		const backend = createMemoryQueueBackend();
		const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
		const taskB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

		let conflictActive = true;
		const serverLatestA = { ...sampleTask(taskA, 5), title: 'Remote Edit A' };

		const fetchMock = vi.fn<typeof fetch>((input, init) => {
			const url = urlOf(input);
			const body = jsonBodyOf(init);
			if (url === `/api/tasks/${taskA}`) {
				if (conflictActive && body.expectedVersion !== 5) {
					return Promise.resolve(
						new Response(JSON.stringify({ error: 'Version conflict', latest: serverLatestA }), {
							status: 409
						})
					);
				}
				return Promise.resolve(
					new Response(
						JSON.stringify({
							task: {
								...serverLatestA,
								version: 6,
								title: typeof body.title === 'string' ? body.title : 'Mine'
							},
							spawnedNextTask: null
						}),
						{ status: 200 }
					)
				);
			}
			if (url === `/api/tasks/${taskB}`) {
				return Promise.resolve(
					new Response(
						JSON.stringify({
							task: { ...sampleTask(taskB, 2), title: 'Synced B' },
							spawnedNextTask: null
						}),
						{ status: 200 }
					)
				);
			}
			return Promise.resolve(new Response('{}', { status: 404 }));
		});

		const queue = new OfflineQueueCoordinator({ userId: 'user-a', backend, fetchFn: fetchMock });
		await queue.enqueueUpdate(taskA, { title: 'Local A', expectedVersion: 2 });
		await queue.enqueueUpdate(taskB, { title: 'Local B', expectedVersion: 1 });

		const firstFlush = await queue.flush();
		expect(firstFlush.syncedCount).toBe(1);
		expect(firstFlush.conflicts).toHaveLength(1);
		expect(firstFlush.conflicts[0]?.taskId).toBe(taskA);
		expect(firstFlush.remainingCount).toBe(1);

		// Keep Mine rebases taskA onto version 5 and succeeds on next flush
		conflictActive = false;
		await queue.rebaseTaskForKeepMine(taskA, 5);
		const secondFlush = await queue.flush();
		expect(secondFlush.syncedCount).toBe(1);
		expect(secondFlush.remainingCount).toBe(0);
		expect(secondFlush.updatedTasks[0]?.title).toBe('Local A');
	});

	it('preserves queue on network failure or 401 without dropping mutations', async () => {
		const backend = createMemoryQueueBackend();
		const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
		const queue = new OfflineQueueCoordinator({
			userId: 'user-a',
			backend,
			fetchFn: () => Promise.resolve(new Response('{}', { status: 401 }))
		});

		await queue.enqueueUpdate(taskA, { title: 'Wait for reauth', expectedVersion: 1 });
		const res = await queue.flush();
		expect(res.aborted).toBe(true);
		expect(res.unauthorized).toBe(true);
		expect(res.remainingCount).toBe(1);
	});

	it('computes deterministic optimistic elapsed work time across offline transitions', () => {
		const created = buildOptimisticTaskFromCreate(
			'user-a',
			{
				title: 'Focus block',
				description: '',
				status: 'not_started',
				priority: 'medium',
				horizon: 'today',
				scheduledAt: null,
				deadlineAt: null,
				estimatedMinutes: 60,
				repeat: 'none',
				channels: { webPush: true, email: true },
				reminders: []
			},
			'2026-12-17T10:00:00.000Z'
		);

		const started = applyOptimisticUpdateToTask(
			created,
			{ status: 'in_progress', clientTimestamp: '2026-12-17T10:05:00.000Z' },
			'2026-12-17T10:05:00.000Z'
		);
		expect(started.status).toBe('in_progress');
		expect(started.activeRunStartedAt).toBe('2026-12-17T10:05:00.000Z');

		const paused = applyOptimisticUpdateToTask(
			started,
			{ status: 'paused', clientTimestamp: '2026-12-17T10:20:00.000Z' },
			'2026-12-17T10:20:00.000Z'
		);
		expect(paused.status).toBe('paused');
		expect(paused.loggedSeconds).toBe(900);
		expect(paused.activeRunStartedAt).toBeNull();
	});
});
