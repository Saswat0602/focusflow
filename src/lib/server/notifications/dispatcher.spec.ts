import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import { verifyCronBearerToken } from './cron-auth.ts';
import { dispatchDueReminders, dispatchTestAlert } from './dispatcher.ts';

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
});
