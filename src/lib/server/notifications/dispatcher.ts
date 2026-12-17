import type { Db } from 'mongodb';
import { getDb } from '#lib/server/db/client.ts';
import { ensureIndexes } from '#lib/server/db/indexes.ts';
import type { TaskDocument, TaskReminderDocument } from '#lib/server/tasks/task-repository.ts';
import type { UserPreferencesDocument } from '#lib/server/preferences/preferences-repository.ts';
import { sendTaskReminderEmail } from './email-sender.ts';
import { sendWebPushToUser, type WebPushPayload, type WebPushSendSummary } from './web-push.ts';

export interface NotificationLogDocument {
	_id: string;
	userId: string;
	taskId: string;
	reminderId: string;
	taskTitle: string;
	recipientEmail: string | null;
	webPushStatus: 'sent' | 'partial' | 'failed' | 'skipped';
	webPushDeliveredCount: number;
	emailStatus: 'sent' | 'failed' | 'skipped';
	errorSummary: string | null;
	readAt: Date | null;
	createdAt: Date;
}

export interface NotificationLogDto {
	id: string;
	taskId: string;
	reminderId: string;
	taskTitle: string;
	recipientEmail: string | null;
	webPushStatus: 'sent' | 'partial' | 'failed' | 'skipped';
	webPushDeliveredCount: number;
	emailStatus: 'sent' | 'failed' | 'skipped';
	errorSummary: string | null;
	readAt: string | null;
	createdAt: string;
}

export function logDocToDto(doc: NotificationLogDocument): NotificationLogDto {
	return {
		id: doc._id,
		taskId: doc.taskId,
		reminderId: doc.reminderId,
		taskTitle: doc.taskTitle,
		recipientEmail: doc.recipientEmail,
		webPushStatus: doc.webPushStatus,
		webPushDeliveredCount: doc.webPushDeliveredCount,
		emailStatus: doc.emailStatus,
		errorSummary: doc.errorSummary,
		readAt: doc.readAt ? doc.readAt.toISOString() : null,
		createdAt: doc.createdAt.toISOString()
	};
}

type LogListener = (log: NotificationLogDto) => void;
const listenersByUser = new Map<string, Set<LogListener>>();

export function subscribeUserLogStream(userId: string, fn: LogListener): () => void {
	let set = listenersByUser.get(userId);
	if (!set) {
		set = new Set();
		listenersByUser.set(userId, set);
	}
	set.add(fn);
	return () => {
		set?.delete(fn);
		if (set && set.size === 0) listenersByUser.delete(userId);
	};
}

function emitUserLog(userId: string, log: NotificationLogDto): void {
	const set = listenersByUser.get(userId);
	if (!set) return;
	for (const listener of set) {
		try {
			listener(log);
		} catch {
			// Ignore disconnected SSE listeners
		}
	}
}

export interface DispatcherDeps {
	db?: Db;
	sendPush?: (userId: string, payload: WebPushPayload) => Promise<WebPushSendSummary>;
	sendEmail?: typeof sendTaskReminderEmail;
}

export interface DispatchSummary {
	claimed: number;
	sent: number;
	requeued: number;
	cancelled: number;
	failed: number;
	processedReminderIds: string[];
}

const STALE_LOCK_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3;

export async function recoverStaleReminderLocks(db: Db, now: Date): Promise<void> {
	const col = db.collection<TaskReminderDocument>('task_reminders');
	const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);

	await col.updateMany(
		{
			status: 'processing',
			processingAt: { $lt: staleBefore },
			attemptCount: { $lt: MAX_ATTEMPTS }
		},
		{ $set: { status: 'pending', processingAt: null, updatedAt: now } }
	);

	await col.updateMany(
		{
			status: 'processing',
			processingAt: { $lt: staleBefore },
			attemptCount: { $gte: MAX_ATTEMPTS }
		},
		{
			$set: {
				status: 'failed',
				processingAt: null,
				lastError: 'Timed out after max delivery attempts',
				updatedAt: now
			}
		}
	);
}

async function resolveUserRecipientAndTimezone(
	db: Db,
	userId: string
): Promise<{ timezone: string; recipientEmail: string | null }> {
	const prefsCol = db.collection<UserPreferencesDocument>('user_preferences');
	const prefs = await prefsCol.findOne({ _id: userId });
	const timezone = prefs?.timezone || 'UTC';

	if (prefs?.notificationEmail && prefs.notificationEmailVerified) {
		return { timezone, recipientEmail: prefs.notificationEmail };
	}

	const userDoc = await db
		.collection<{ _id?: string; id?: string; email?: string }>('user')
		.findOne({ $or: [{ id: userId }, { _id: userId }] });
	return { timezone, recipientEmail: userDoc?.email ?? null };
}

export async function dispatchDueReminders(
	options: {
		now?: Date;
		batchLimit?: number;
		userIdFilter?: string;
	} = {},
	deps: DispatcherDeps = {}
): Promise<DispatchSummary> {
	const db = deps.db ?? (await getDb());
	if (!deps.db) {
		await ensureIndexes(db);
	}

	const now = options.now ?? new Date();
	const batchLimit = Math.min(100, Math.max(1, options.batchLimit ?? 40));

	await recoverStaleReminderLocks(db, now);

	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');
	const tasksCol = db.collection<TaskDocument>('tasks');
	const logsCol = db.collection<NotificationLogDocument>('notification_logs');

	const sendPushFn = deps.sendPush ?? ((uid, payload) => sendWebPushToUser(uid, payload, { db }));
	const sendEmailFn = deps.sendEmail ?? sendTaskReminderEmail;

	const summary: DispatchSummary = {
		claimed: 0,
		sent: 0,
		requeued: 0,
		cancelled: 0,
		failed: 0,
		processedReminderIds: []
	};

	for (let i = 0; i < batchLimit; i += 1) {
		const claimFilter: Record<string, unknown> = {
			deletedAt: null,
			status: 'pending',
			triggerAt: { $lte: now }
		};
		if (options.userIdFilter) {
			claimFilter.userId = options.userIdFilter;
		}

		const claimed = await remindersCol.findOneAndUpdate(
			claimFilter,
			{
				$set: { status: 'processing', processingAt: now, updatedAt: now },
				$inc: { attemptCount: 1 }
			},
			{ sort: { triggerAt: 1 }, returnDocument: 'after' }
		);

		if (!claimed) break;
		summary.claimed += 1;

		const task = await tasksCol.findOne({
			_id: claimed.taskId,
			userId: claimed.userId,
			deletedAt: null,
			status: { $ne: 'completed' }
		});

		if (!task) {
			await remindersCol.updateOne(
				{ _id: claimed._id },
				{ $set: { status: 'cancelled', processingAt: null, updatedAt: now } }
			);
			summary.cancelled += 1;
			summary.processedReminderIds.push(claimed._id);
			continue;
		}

		const { timezone, recipientEmail } = await resolveUserRecipientAndTimezone(db, claimed.userId);

		let nextWebPushState = claimed.webPushState;
		let nextEmailState = claimed.emailState;
		let pushDeliveredCount = 0;
		const errors: string[] = [];

		// 1. Web Push dispatch (skipped if already delivered or disabled)
		if (
			claimed.channels.webPush &&
			(claimed.webPushState === 'pending' || claimed.webPushState === 'failed')
		) {
			const pushRes = await sendPushFn(claimed.userId, {
				title: task.title,
				body: task.description || 'Scheduled FocusFlow reminder',
				taskId: task._id,
				url: `/today?task=${encodeURIComponent(task._id)}`,
				tag: `task-${task._id}`
			});
			pushDeliveredCount = pushRes.delivered;
			if (pushRes.delivered > 0) {
				nextWebPushState = 'sent';
			} else if (pushRes.attempted === 0 && !pushRes.error) {
				nextWebPushState = 'skipped';
			} else {
				nextWebPushState = 'failed';
				if (pushRes.error) errors.push(`Push: ${pushRes.error}`);
			}
		} else if (!claimed.channels.webPush) {
			nextWebPushState = 'skipped';
		}

		// 2. Gmail SMTP Email dispatch (independent from Web Push so retries never double-push)
		if (
			claimed.channels.email &&
			(claimed.emailState === 'pending' || claimed.emailState === 'failed')
		) {
			if (!recipientEmail) {
				nextEmailState = 'skipped';
			} else {
				const emailRes = await sendEmailFn({
					toEmail: recipientEmail,
					taskId: task._id,
					taskTitle: task.title,
					taskDescription: task.description,
					priority: task.priority,
					status: task.status,
					deadlineAt: task.deadlineAt,
					timezone
				});
				if (emailRes.ok) {
					nextEmailState = 'sent';
				} else {
					nextEmailState = 'failed';
					errors.push(`Email: ${emailRes.error}`);
				}
			}
		} else if (!claimed.channels.email) {
			nextEmailState = 'skipped';
		}

		const hasFailure =
			(claimed.channels.webPush && nextWebPushState === 'failed') ||
			(claimed.channels.email && nextEmailState === 'failed');

		let finalStatus: TaskReminderDocument['status'] = 'sent';
		if (hasFailure) {
			if (claimed.attemptCount < MAX_ATTEMPTS) {
				finalStatus = 'pending';
				summary.requeued += 1;
			} else {
				finalStatus = 'failed';
				summary.failed += 1;
			}
		} else {
			summary.sent += 1;
		}

		const errorSummary = errors.length > 0 ? errors.join(' | ').slice(0, 400) : null;

		const nextTriggerAt =
			finalStatus === 'pending'
				? new Date(now.getTime() + 5_000 * claimed.attemptCount)
				: claimed.triggerAt;

		await remindersCol.updateOne(
			{ _id: claimed._id },
			{
				$set: {
					status: finalStatus,
					triggerAt: nextTriggerAt,
					webPushState: nextWebPushState,
					emailState: nextEmailState,
					processingAt: null,
					sentAt: finalStatus === 'sent' ? now : null,
					lastError: errorSummary,
					updatedAt: now
				}
			}
		);

		if (finalStatus !== 'pending') {
			summary.processedReminderIds.push(claimed._id);
		}

		const logId = crypto.randomUUID();
		const logWebPushStatus: NotificationLogDocument['webPushStatus'] =
			nextWebPushState === 'sent' ? 'sent' : nextWebPushState === 'failed' ? 'failed' : 'skipped';
		const logEmailStatus: NotificationLogDocument['emailStatus'] =
			nextEmailState === 'sent' ? 'sent' : nextEmailState === 'failed' ? 'failed' : 'skipped';

		const logDoc = await logsCol.findOneAndUpdate(
			{ reminderId: claimed._id },
			{
				$set: {
					userId: claimed.userId,
					taskId: task._id,
					taskTitle: task.title,
					recipientEmail: claimed.channels.email ? recipientEmail : null,
					webPushStatus: logWebPushStatus,
					webPushDeliveredCount: pushDeliveredCount,
					emailStatus: logEmailStatus,
					errorSummary
				},
				$setOnInsert: {
					_id: logId,
					reminderId: claimed._id,
					readAt: null,
					createdAt: now
				}
			},
			{ upsert: true, returnDocument: 'after' }
		);

		if (logDoc && finalStatus === 'sent') {
			emitUserLog(claimed.userId, logDocToDto(logDoc));
		}
	}

	return summary;
}

/**
 * Fires an immediate test notification across Web Push, Gmail SMTP, SSE, and notification logs
 * without creating any task document in the user's schedule.
 */
export async function dispatchTestAlert(
	userId: string,
	deps: DispatcherDeps = {}
): Promise<NotificationLogDto> {
	const db = deps.db ?? (await getDb());
	if (!deps.db) {
		await ensureIndexes(db);
	}

	const now = new Date();
	const { timezone, recipientEmail } = await resolveUserRecipientAndTimezone(db, userId);
	const sendPushFn = deps.sendPush ?? ((uid, payload) => sendWebPushToUser(uid, payload, { db }));
	const sendEmailFn = deps.sendEmail ?? sendTaskReminderEmail;

	const errors: string[] = [];
	const pushRes = await sendPushFn(userId, {
		title: 'FocusFlow Test Alert',
		body: 'Your Web Push notifications and sound chime are active.',
		url: '/notifications',
		tag: 'focusflow-test-alert'
	});

	let webPushStatus: NotificationLogDocument['webPushStatus'] = 'skipped';
	if (pushRes.delivered > 0) {
		webPushStatus = 'sent';
	} else if (pushRes.attempted > 0 || pushRes.error) {
		webPushStatus = 'failed';
		if (pushRes.error) errors.push(`Push: ${pushRes.error}`);
	}

	let emailStatus: NotificationLogDocument['emailStatus'] = 'skipped';
	if (recipientEmail) {
		const emailRes = await sendEmailFn({
			toEmail: recipientEmail,
			taskId: 'test-alert',
			taskTitle: 'FocusFlow Test Notification',
			taskDescription:
				'This test verified live Web Push, Gmail SMTP delivery, and real-time in-app alerts without adding any task to your schedule.',
			priority: 'high',
			status: 'in_progress',
			deadlineAt: null,
			timezone
		});
		if (emailRes.ok) {
			emailStatus = 'sent';
		} else {
			emailStatus = 'failed';
			errors.push(`Email: ${emailRes.error}`);
		}
	}

	const doc: NotificationLogDocument = {
		_id: crypto.randomUUID(),
		userId,
		taskId: 'test-alert',
		reminderId: `test-${crypto.randomUUID()}`,
		taskTitle: 'FocusFlow Test Alert',
		recipientEmail,
		webPushStatus,
		webPushDeliveredCount: pushRes.delivered,
		emailStatus,
		errorSummary: errors.length > 0 ? errors.join(' | ').slice(0, 400) : null,
		readAt: null,
		createdAt: now
	};

	await db.collection<NotificationLogDocument>('notification_logs').insertOne(doc);
	const dto = logDocToDto(doc);
	emitUserLog(userId, dto);
	return dto;
}
