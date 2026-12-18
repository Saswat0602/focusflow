import { describe, expect, it, vi } from 'vitest';
import { ObjectId, type Db } from 'mongodb';
import { verifyCronBearerToken } from './cron-auth.ts';
import { dispatchDueReminders, dispatchTestAlert } from './dispatcher.ts';
import { scheduleReminderWakeups } from './scheduler.ts';

describe('cron bearer auth & atomic reminder dispatcher', () => {
	it('verifies CRON_SECRET timing-safely without throwing on unequal lengths', () => {
		const secret = 's'.repeat(32);
		expect(verifyCronBearerToken(`Bearer ${secret}`, secret)).toBe(true);
		expect(verifyCronBearerToken('Bearer short', secret)).toBe(false);
		expect(verifyCronBearerToken(null, secret)).toBe(false);
	});

	it('retries only failed email channel without sending duplicate web pushes', async () => {
		const now = new Date('2026-12-17T12:00:00.000Z');
		const reminders: Array<Record<string, unknown>> = [
			{
				_id: 'rem-1',
				userId: 'u1',
				taskId: 'task-1',
				triggerAt: new Date('2026-12-17T11:59:00.000Z'),
				offsetMinutes: 0,
				channels: { webPush: true, email: true },
				status: 'pending',
				webPushState: 'pending',
				emailState: 'pending',
				processingAt: null,
				attemptCount: 0,
				sentAt: null,
				lastError: null,
				deletedAt: null,
				createdAt: now,
				updatedAt: now
			}
		];
		const tasks: Array<Record<string, unknown>> = [
			{
				_id: 'task-1',
				userId: 'u1',
				title: 'Submit tax filing',
				description: 'Attach receipts',
				priority: 'high',
				status: 'in_progress',
				deadlineAt: new Date('2026-12-17T12:00:00.000Z'),
				deletedAt: null
			}
		];
		const prefs: Array<Record<string, unknown>> = [
			{
				_id: 'u1',
				timezone: 'UTC',
				notificationEmail: 'me@gmail.com',
				notificationEmailVerified: true
			}
		];
		const logs: Array<Record<string, unknown>> = [];

		function match(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
			for (const [k, v] of Object.entries(filter)) {
				const actual = doc[k];
				if (v && typeof v === 'object' && !(v instanceof Date)) {
					const op = v as Record<string, unknown>;
					if ('$lte' in op && op.$lte instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() > op.$lte.getTime()) return false;
					}
					if ('$lt' in op && op.$lt instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() >= op.$lt.getTime()) return false;
					}
					if ('$ne' in op && actual === op.$ne) return false;
				} else if (actual !== v) {
					return false;
				}
			}
			return true;
		}

		const fakeDb = {
			collection(name: string) {
				const arr =
					name === 'task_reminders'
						? reminders
						: name === 'tasks'
							? tasks
							: name === 'user_preferences'
								? prefs
								: logs;
				return {
					findOne: (filter: Record<string, unknown>) =>
						Promise.resolve(arr.find((r) => match(r, filter)) ?? null),
					updateOne: (
						filter: Record<string, unknown>,
						update: { $set?: Record<string, unknown> }
					) => {
						const target = arr.find((r) => match(r, filter));
						if (target && update.$set) Object.assign(target, update.$set);
						return Promise.resolve({ modifiedCount: target ? 1 : 0 });
					},
					updateMany: () => Promise.resolve({ modifiedCount: 0 }),
					findOneAndUpdate: (
						filter: Record<string, unknown>,
						update: {
							$set?: Record<string, unknown>;
							$setOnInsert?: Record<string, unknown>;
							$inc?: Record<string, number>;
						},
						opts?: { upsert?: boolean }
					) => {
						let target = arr.find((r) => match(r, filter));
						if (!target && opts?.upsert) {
							target = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
							arr.push(target);
							return Promise.resolve({ ...target });
						}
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

		const sendPush = vi.fn().mockResolvedValue({
			attempted: 1,
			delivered: 1,
			failed: 0,
			pruned: 0,
			error: null
		});
		const sendEmail = vi
			.fn()
			.mockResolvedValueOnce({ ok: false, error: 'Transient SMTP timeout' })
			.mockResolvedValueOnce({ ok: true, messageId: 'msg-1' });

		// First sweep: Web Push succeeds, SMTP fails -> reminder requeued with webPushState='sent'
		const first = await dispatchDueReminders({ now }, { db: fakeDb, sendPush, sendEmail });
		expect(first.sent).toBe(0);
		expect(first.requeued).toBe(1);
		expect(sendPush).toHaveBeenCalledTimes(1);
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(reminders[0]?.webPushState).toBe('sent');
		expect(reminders[0]?.emailState).toBe('failed');
		expect(reminders[0]?.status).toBe('pending');

		// Second sweep: retries ONLY Email, never sends duplicate Web Push
		const second = await dispatchDueReminders(
			{ now: new Date(now.getTime() + 5000) },
			{ db: fakeDb, sendPush, sendEmail }
		);
		expect(second.sent).toBe(1);
		expect(sendPush).toHaveBeenCalledTimes(1);
		expect(sendEmail).toHaveBeenCalledTimes(2);
		expect(reminders[0]?.status).toBe('sent');
		expect(reminders[0]?.emailState).toBe('sent');
	});

	it('dispatches a test alert without creating any task or reminder document', async () => {
		const insertedLogs: Array<Record<string, unknown>> = [];
		const fakeDb = {
			collection(name: string) {
				if (name === 'user_preferences') {
					return {
						findOne: () =>
							Promise.resolve({
								_id: 'u1',
								timezone: 'Asia/Kolkata',
								notificationEmail: 'saswat@example.com',
								notificationEmailVerified: true
							})
					};
				}
				if (name === 'notification_logs') {
					return {
						insertOne: (doc: Record<string, unknown>) => {
							insertedLogs.push(doc);
							return Promise.resolve({ insertedId: doc._id });
						}
					};
				}
				throw new Error(`Unexpected write/read on ${name} during test alert`);
			}
		} as unknown as Db;

		const sendPush = vi.fn().mockResolvedValue({
			attempted: 1,
			delivered: 1,
			failed: 0,
			pruned: 0,
			error: null
		});
		const sendEmail = vi.fn().mockResolvedValue({ ok: true, messageId: 'test-msg' });

		const log = await dispatchTestAlert('u1', { db: fakeDb, sendPush, sendEmail });
		expect(log.taskId).toBe('test-alert');
		expect(log.webPushStatus).toBe('sent');
		expect(log.emailStatus).toBe('sent');
		expect(insertedLogs).toHaveLength(1);
		expect(sendPush).toHaveBeenCalledTimes(1);
		expect(sendEmail).toHaveBeenCalledTimes(1);
	});

	it('resolves user email via ObjectId fallback and still delivers email when Web Push fails', async () => {
		const userObjectId = new ObjectId();
		const userId = userObjectId.toHexString();
		const now = new Date('2026-12-18T11:00:00.000Z');
		const reminders: Array<Record<string, unknown>> = [
			{
				_id: 'rem-oid',
				userId,
				taskId: 'task-oid',
				triggerAt: new Date('2026-12-18T10:59:00.000Z'),
				offsetMinutes: 0,
				channels: { webPush: true, email: true },
				status: 'pending',
				webPushState: 'pending',
				emailState: 'pending',
				processingAt: null,
				attemptCount: 0,
				sentAt: null,
				lastError: null,
				deletedAt: null,
				createdAt: now,
				updatedAt: now
			}
		];
		const tasks: Array<Record<string, unknown>> = [
			{
				_id: 'task-oid',
				userId,
				title: 'Closed-tab email fallback',
				description: 'Send email even if push has no active devices or fails',
				priority: 'high',
				status: 'not_started',
				deadlineAt: new Date('2026-12-18T11:00:00.000Z'),
				deletedAt: null
			}
		];
		const users: Array<Record<string, unknown>> = [
			{ _id: userObjectId, email: 'fallback@gmail.com' }
		];
		const logs: Array<Record<string, unknown>> = [];

		function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
			if ('$or' in filter && Array.isArray(filter.$or)) {
				return filter.$or.some((branch) => matchesFilter(doc, branch as Record<string, unknown>));
			}
			for (const [k, v] of Object.entries(filter)) {
				const actual = doc[k];
				if (actual instanceof ObjectId && v instanceof ObjectId) {
					if (!actual.equals(v)) return false;
					continue;
				}
				if (v && typeof v === 'object' && !(v instanceof Date) && !(v instanceof ObjectId)) {
					const op = v as Record<string, unknown>;
					if ('$lte' in op && op.$lte instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() > op.$lte.getTime()) return false;
					}
					if ('$lt' in op && op.$lt instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() >= op.$lt.getTime()) return false;
					}
					if ('$ne' in op && actual === op.$ne) return false;
				} else if (actual !== v) {
					return false;
				}
			}
			return true;
		}

		const fakeDb = {
			collection(name: string) {
				const arr =
					name === 'task_reminders'
						? reminders
						: name === 'tasks'
							? tasks
							: name === 'user'
								? users
								: name === 'notification_logs'
									? logs
									: [];
				return {
					findOne: (filter: Record<string, unknown>) =>
						Promise.resolve(arr.find((r) => matchesFilter(r, filter)) ?? null),
					updateOne: (
						filter: Record<string, unknown>,
						update: { $set?: Record<string, unknown> }
					) => {
						const target = arr.find((r) => matchesFilter(r, filter));
						if (target && update.$set) Object.assign(target, update.$set);
						return Promise.resolve({ modifiedCount: target ? 1 : 0 });
					},
					updateMany: () => Promise.resolve({ modifiedCount: 0 }),
					findOneAndUpdate: (
						filter: Record<string, unknown>,
						update: {
							$set?: Record<string, unknown>;
							$setOnInsert?: Record<string, unknown>;
							$inc?: Record<string, number>;
						},
						opts?: { upsert?: boolean }
					) => {
						let target = arr.find((r) => matchesFilter(r, filter));
						if (!target && opts?.upsert) {
							target = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
							arr.push(target);
							return Promise.resolve({ ...target });
						}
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

		const sendPush = vi.fn().mockResolvedValue({
			attempted: 1,
			delivered: 0,
			failed: 1,
			pruned: 0,
			error: 'HTTP 403: Device push blocked'
		});
		const sendEmail = vi.fn().mockResolvedValue({ ok: true, messageId: 'oid-email-1' });

		await dispatchDueReminders({ now }, { db: fakeDb, sendPush, sendEmail });
		expect(sendEmail).toHaveBeenCalledWith(
			expect.objectContaining({ toEmail: 'fallback@gmail.com' })
		);
		expect(reminders[0]?.emailState).toBe('sent');
		expect(reminders[0]?.webPushState).toBe('failed');
		expect(logs[0]?.emailStatus).toBe('sent');
	});

	it('returns 0 cleanly from scheduleReminderWakeups when QSTASH_TOKEN is not configured', async () => {
		const fetchSpy = vi.fn();
		const scheduled = await scheduleReminderWakeups(
			[
				{
					id: 'r-future',
					triggerAt: new Date(Date.now() + 120_000).toISOString(),
					offsetMinutes: 0,
					channels: { webPush: true, email: true },
					status: 'pending',
					webPushState: 'pending',
					emailState: 'pending',
					sentAt: null
				}
			],
			fetchSpy as typeof fetch
		);
		expect(scheduled).toBe(0);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('schedules and dispatches 6-hour overdue follow-up reminders once per slot until completed', async () => {
		const deadline = new Date('2026-12-18T06:00:00.000Z');
		const sixHoursLater = new Date('2026-12-18T12:05:00.000Z');

		const tasks: Array<Record<string, unknown>> = [
			{
				_id: 'task-overdue',
				userId: 'u1',
				title: 'Submit tax form',
				description: 'Upload PDF receipt',
				priority: 'urgent',
				status: 'not_started',
				deadlineAt: deadline,
				channels: { webPush: true, email: true },
				deletedAt: null
			}
		];
		const reminders: Array<Record<string, unknown>> = [];
		const prefs: Array<Record<string, unknown>> = [
			{
				_id: 'u1',
				timezone: 'UTC',
				notificationEmail: 'me@gmail.com',
				notificationEmailVerified: true
			}
		];
		const logs: Array<Record<string, unknown>> = [];

		function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
			if ('$or' in filter && Array.isArray(filter.$or)) {
				const ok = filter.$or.some((branch) =>
					matchesFilter(doc, branch as Record<string, unknown>)
				);
				if (!ok) return false;
			}
			for (const [k, v] of Object.entries(filter)) {
				if (k === '$or') continue;
				const parts = k.split('.');
				let actual: unknown = doc;
				for (const part of parts) {
					actual =
						actual && typeof actual === 'object'
							? (actual as Record<string, unknown>)[part]
							: undefined;
				}
				if (v && typeof v === 'object' && !(v instanceof Date)) {
					const op = v as Record<string, unknown>;
					if ('$lte' in op && op.$lte instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() > op.$lte.getTime()) return false;
					}
					if ('$lt' in op && op.$lt instanceof Date) {
						if (!(actual instanceof Date) || actual.getTime() >= op.$lt.getTime()) return false;
					}
					if ('$ne' in op && actual === op.$ne) return false;
					if ('$in' in op && Array.isArray(op.$in)) {
						if (!op.$in.includes(actual)) return false;
					}
				} else if (actual !== v) {
					return false;
				}
			}
			return true;
		}

		const fakeDb = {
			collection(name: string) {
				const arr =
					name === 'task_reminders'
						? reminders
						: name === 'tasks'
							? tasks
							: name === 'user_preferences'
								? prefs
								: logs;
				return {
					find: (filter: Record<string, unknown>) => ({
						limit: () => ({
							toArray: () => Promise.resolve(arr.filter((r) => matchesFilter(r, filter)))
						})
					}),
					findOne: (filter: Record<string, unknown>) =>
						Promise.resolve(arr.find((r) => matchesFilter(r, filter)) ?? null),
					updateOne: (
						filter: Record<string, unknown>,
						update: { $set?: Record<string, unknown>; $setOnInsert?: Record<string, unknown> },
						opts?: { upsert?: boolean }
					) => {
						const target = arr.find((r) => matchesFilter(r, filter));
						if (!target && opts?.upsert) {
							arr.push({ ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) });
							return Promise.resolve({ modifiedCount: 0, upsertedCount: 1 });
						}
						if (target && update.$set) Object.assign(target, update.$set);
						return Promise.resolve({ modifiedCount: target ? 1 : 0, upsertedCount: 0 });
					},
					updateMany: () => Promise.resolve({ modifiedCount: 0 }),
					findOneAndUpdate: (
						filter: Record<string, unknown>,
						update: {
							$set?: Record<string, unknown>;
							$setOnInsert?: Record<string, unknown>;
							$inc?: Record<string, number>;
						},
						opts?: { upsert?: boolean }
					) => {
						let target = arr.find((r) => matchesFilter(r, filter));
						if (!target && opts?.upsert) {
							target = { ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) };
							arr.push(target);
							return Promise.resolve({ ...target });
						}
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

		const sendPush = vi.fn().mockResolvedValue({
			attempted: 1,
			delivered: 1,
			failed: 0,
			pruned: 0,
			error: null
		});
		const sendEmail = vi.fn().mockResolvedValue({ ok: true, messageId: 'm1' });

		const first = await dispatchDueReminders(
			{ now: sixHoursLater },
			{ db: fakeDb, sendPush, sendEmail }
		);
		expect(first.sent).toBe(1);
		expect(sendPush).toHaveBeenCalledWith(
			'u1',
			expect.objectContaining({
				title: 'Overdue (6h): Submit tax form',
				body: expect.stringContaining('Upload PDF receipt') as string
			})
		);
		expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ overdueLabel: '6h' }));

		// Re-running within the same 6h slot must NOT re-send
		const second = await dispatchDueReminders(
			{ now: sixHoursLater },
			{ db: fakeDb, sendPush, sendEmail }
		);
		expect(second.sent).toBe(0);
		expect(sendPush).toHaveBeenCalledTimes(1);
		expect(sendEmail).toHaveBeenCalledTimes(1);

		// 12h slot (slot 2) is intentionally skipped to avoid Gmail spam throttling
		const twelveHoursLater = new Date('2026-12-18T18:05:00.000Z');
		const skipped = await dispatchDueReminders(
			{ now: twelveHoursLater },
			{ db: fakeDb, sendPush, sendEmail }
		);
		expect(skipped.sent).toBe(0);
		expect(sendEmail).toHaveBeenCalledTimes(1);
	});
});
