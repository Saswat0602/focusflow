import { describe, expect, it } from 'vitest';
import type { Db, MongoClient } from 'mongodb';
import {
	createTask,
	escapeRegex,
	softDeleteTask,
	updateTask,
	type RepoDeps
} from './task-repository.ts';

function createFakeRepoDeps(): {
	deps: RepoDeps;
	stores: Map<string, Array<Record<string, unknown>>>;
} {
	const stores = new Map<string, Array<Record<string, unknown>>>([
		['tasks', []],
		['task_reminders', []],
		['mutation_receipts', []]
	]);

	function matches(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
		for (const [k, v] of Object.entries(filter)) {
			if (k === '$or' && Array.isArray(v)) {
				if (!v.some((sub) => matches(doc, sub as Record<string, unknown>))) return false;
				continue;
			}
			const actual = doc[k];
			if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof RegExp)) {
				const op = v as Record<string, unknown>;
				if ('$in' in op && Array.isArray(op.$in)) {
					if (!op.$in.includes(actual)) return false;
				}
				if ('$ne' in op) {
					if (actual === op.$ne) return false;
				}
				if ('$gt' in op && op.$gt instanceof Date) {
					if (!(actual instanceof Date) || actual.getTime() <= op.$gt.getTime()) return false;
				}
				if ('$lte' in op && op.$lte instanceof Date) {
					if (!(actual instanceof Date) || actual.getTime() > op.$lte.getTime()) return false;
				}
			} else if (v instanceof RegExp) {
				if (typeof actual !== 'string' || !v.test(actual)) return false;
			} else if (actual !== v) {
				return false;
			}
		}
		return true;
	}

	const db = {
		collection(name: string) {
			const rows = stores.get(name) ?? [];
			stores.set(name, rows);
			return {
				findOne(filter: Record<string, unknown>) {
					return Promise.resolve(rows.find((r) => matches(r, filter)) ?? null);
				},
				find(filter: Record<string, unknown>) {
					const filtered = rows.filter((r) => matches(r, filter));
					return {
						toArray: () => Promise.resolve(filtered.map((d) => ({ ...d }))),
						sort: () => ({
							skip: () => ({ limit: () => ({ toArray: () => Promise.resolve(filtered) }) })
						})
					};
				},
				insertOne(doc: Record<string, unknown>) {
					if (
						name === 'tasks' &&
						doc.idempotencyKey &&
						doc.deletedAt === null &&
						rows.some(
							(r) =>
								r.userId === doc.userId &&
								r.idempotencyKey === doc.idempotencyKey &&
								r.deletedAt === null
						)
					) {
						return Promise.reject(Object.assign(new Error('Duplicate key'), { code: 11000 }));
					}
					rows.push({ ...doc });
					return Promise.resolve({ insertedId: doc._id });
				},
				insertMany(docs: Array<Record<string, unknown>>) {
					for (const d of docs) rows.push({ ...d });
					return Promise.resolve({ insertedCount: docs.length });
				},
				updateOne(filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) {
					const target = rows.find((r) => matches(r, filter));
					if (target && update.$set) Object.assign(target, update.$set);
					return Promise.resolve({ modifiedCount: target ? 1 : 0 });
				},
				updateMany(filter: Record<string, unknown>, update: { $set?: Record<string, unknown> }) {
					let count = 0;
					for (const r of rows) {
						if (matches(r, filter)) {
							if (update.$set) Object.assign(r, update.$set);
							count += 1;
						}
					}
					return Promise.resolve({ modifiedCount: count });
				},
				findOneAndUpdate(
					filter: Record<string, unknown>,
					update: { $set?: Record<string, unknown>; $inc?: Record<string, number> }
				) {
					const target = rows.find((r) => matches(r, filter));
					if (!target) return Promise.resolve(null);
					if (update.$set) Object.assign(target, update.$set);
					if (update.$inc) {
						for (const [k, n] of Object.entries(update.$inc)) {
							target[k] = (Number(target[k] ?? 0) || 0) + n;
						}
					}
					return Promise.resolve({ ...target });
				}
			};
		}
	} as unknown as Db;

	const client = {
		startSession: () => ({
			withTransaction: async (fn: () => Promise<void>) => {
				await fn();
			},
			endSession: async () => {}
		})
	} as unknown as MongoClient;

	return { deps: { db, client }, stores };
}

describe('task-repository', () => {
	it('escapes regex metacharacters to prevent ReDoS', () => {
		expect(escapeRegex('a+b*(c)?[1]')).toBe('a\\+b\\*\\(c\\)\\?\\[1\\]');
	});

	it('creates tasks idempotently and returns existing doc on duplicate key', async () => {
		const { deps, stores } = createFakeRepoDeps();
		const first = await createTask(
			'user-1',
			{
				title: 'Pay electricity bill',
				description: '',
				status: 'not_started',
				priority: 'high',
				horizon: 'today',
				scheduledAt: null,
				deadlineAt: '2026-12-18T12:00:00.000Z',
				estimatedMinutes: 15,
				repeat: 'none',
				channels: { webPush: true, email: true },
				reminders: [{ offsetMinutes: 15 }],
				idempotencyKey: 'idem-1'
			},
			'Asia/Kolkata',
			deps
		);

		const second = await createTask(
			'user-1',
			{
				title: 'Pay electricity bill',
				description: '',
				status: 'not_started',
				priority: 'high',
				horizon: 'today',
				scheduledAt: null,
				deadlineAt: '2026-12-18T12:00:00.000Z',
				estimatedMinutes: 15,
				repeat: 'none',
				channels: { webPush: true, email: true },
				reminders: [{ offsetMinutes: 15 }],
				idempotencyKey: 'idem-1'
			},
			'Asia/Kolkata',
			deps
		);

		expect(second.id).toBe(first.id);
		expect(stores.get('tasks')).toHaveLength(1);
		expect(stores.get('task_reminders')).toHaveLength(1);
	});

	it('detects stale expectedVersion conflicts and deduplicates mutationId retries', async () => {
		const { deps } = createFakeRepoDeps();
		const created = await createTask(
			'user-1',
			{
				title: 'Initial',
				description: '',
				status: 'not_started',
				priority: 'medium',
				horizon: 'today',
				scheduledAt: null,
				deadlineAt: null,
				estimatedMinutes: null,
				repeat: 'none',
				channels: { webPush: true, email: true },
				reminders: []
			},
			'UTC',
			deps
		);

		const updated = await updateTask(
			'user-1',
			created.id,
			{ title: 'Updated', expectedVersion: 1, mutationId: 'mut-1' },
			'UTC',
			deps
		);
		expect(updated.kind).toBe('ok');
		if (updated.kind === 'ok') {
			expect(updated.task.version).toBe(2);
		}

		// Retrying exact same mutationId replays cleanly instead of 409
		const replay = await updateTask(
			'user-1',
			created.id,
			{ title: 'Updated', expectedVersion: 1, mutationId: 'mut-1' },
			'UTC',
			deps
		);
		expect(replay.kind).toBe('ok');

		// New mutationId with stale version returns 409 conflict with latest doc
		const conflict = await updateTask(
			'user-1',
			created.id,
			{ title: 'Stale overwrite', expectedVersion: 1, mutationId: 'mut-2' },
			'UTC',
			deps
		);
		expect(conflict.kind).toBe('conflict');
	});

	it('spawns recurring next task once even if reopened and re-completed, and soft-deletes cleanly', async () => {
		const { deps, stores } = createFakeRepoDeps();
		const created = await createTask(
			'user-1',
			{
				title: 'Daily standup',
				description: '',
				status: 'not_started',
				priority: 'low',
				horizon: 'today',
				scheduledAt: null,
				deadlineAt: '2026-12-17T09:00:00.000Z',
				estimatedMinutes: 15,
				repeat: 'daily',
				channels: { webPush: true, email: false },
				reminders: [{ offsetMinutes: 10 }]
			},
			'UTC',
			deps
		);

		const done1 = await updateTask('user-1', created.id, { status: 'completed' }, 'UTC', deps);
		expect(done1.kind).toBe('ok');
		if (done1.kind === 'ok') {
			expect(done1.spawnedNextTask).not.toBeNull();
			expect(done1.spawnedNextTask?.deadlineAt).toBe('2026-12-18T09:00:00.000Z');
		}

		await updateTask('user-1', created.id, { status: 'in_progress' }, 'UTC', deps);
		const done2 = await updateTask('user-1', created.id, { status: 'completed' }, 'UTC', deps);
		expect(done2.kind).toBe('ok');
		if (done2.kind === 'ok') {
			expect(done2.spawnedNextTask).toBeNull();
		}
		expect(stores.get('tasks')).toHaveLength(2);

		const deleted = await softDeleteTask('user-1', created.id, 'del-1', deps);
		expect(deleted?.deletedAt).not.toBeNull();
	});
});
