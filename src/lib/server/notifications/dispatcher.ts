import { ObjectId, type Db } from 'mongodb';
import { formatZonedDateTime, formatZonedTimeOnly } from '#lib/domain/local-datetime.ts';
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
export const OVERDUE_FOLLOWUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Backed-off follow-up slots (6h, 24h, 48h) to avoid triggering Gmail bulk/spam heuristics
const OVERDUE_FOLLOWUP_SLOTS = new Set([1, 4, 8]);

export function formatOverdueDuration(elapsedMs: number): string {
	const totalMinutes = Math.max(1, Math.floor(elapsedMs / 60_000));
	if (totalMinutes < 60) return `${totalMinutes}m`;
	const totalHours = Math.floor(totalMinutes / 60);
	if (totalHours < 24) return `${totalHours}h`;
	const days = Math.floor(totalHours / 24);
	const remHours = totalHours % 24;
	return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

function buildReminderPushCopy(
	task: Pick<TaskDocument, '_id' | 'title' | 'description' | 'deadlineAt'>,
	timezone: string,
	now: Date
): { payload: WebPushPayload; overdueLabel: string | null } {
	const deadlineMs = task.deadlineAt ? task.deadlineAt.getTime() : null;
	const overdueMs = deadlineMs !== null ? now.getTime() - deadlineMs : 0;
	const isOverdue = deadlineMs !== null && overdueMs >= 5 * 60_000;
	const overdueLabel = isOverdue ? formatOverdueDuration(overdueMs) : null;

	const cleanDesc = task.description.trim();
	const title = overdueLabel
		? `Overdue (${overdueLabel}): ${task.title}`
		: `Reminder: ${task.title}`;

	let body: string;
	if (overdueLabel && task.deadlineAt) {
		const dueLabel = formatZonedDateTime(task.deadlineAt.toISOString(), timezone);
		body = cleanDesc
			? `${cleanDesc} · Due ${dueLabel}`
			: `Was due ${dueLabel}. Tap to mark done or snooze 10m.`;
	} else {
		const dueLabel = task.deadlineAt
			? `Due ${formatZonedTimeOnly(task.deadlineAt.toISOString(), timezone)}`
			: 'Scheduled reminder';
		body = cleanDesc
			? `${cleanDesc} · ${dueLabel}`
			: `${dueLabel}. Tap to mark done or snooze 10m.`;
	}

	return {
		overdueLabel,
		payload: {
			title,
			body,
			taskId: task._id,
			url: `/today?task=${encodeURIComponent(task._id)}`,
			tag: overdueLabel ? `task-overdue-${task._id}` : `task-${task._id}`
		}
	};
}

/**
 * Enqueues deterministic backed-off follow-up reminders (6h, 24h, 48h) for active uncompleted
 * tasks whose deadlines have passed without spamming recipients' inboxes.
 */
export async function enqueueOverdueFollowUpReminders(
	db: Db,
	now: Date,
	userIdFilter?: string
): Promise<number> {
	const tasksCol = db.collection<TaskDocument>('tasks');
	if (typeof tasksCol.find !== 'function') return 0;

	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');
	const overdueCutoff = new Date(now.getTime() - OVERDUE_FOLLOWUP_INTERVAL_MS);

	const taskFilter: Record<string, unknown> = {
		deletedAt: null,
		status: { $ne: 'completed' },
		deadlineAt: { $lte: overdueCutoff },
		$or: [{ 'channels.webPush': true }, { 'channels.email': true }]
	};
	if (userIdFilter) {
		taskFilter.userId = userIdFilter;
	}

	const overdueTasks = await tasksCol.find(taskFilter).limit(50).toArray();
	let enqueued = 0;

	for (const task of overdueTasks) {
		if (!task.deadlineAt) continue;
		const elapsedMs = now.getTime() - task.deadlineAt.getTime();
		const slot = Math.floor(elapsedMs / OVERDUE_FOLLOWUP_INTERVAL_MS);
		if (!OVERDUE_FOLLOWUP_SLOTS.has(slot)) continue;

		const existingActive = await remindersCol.findOne({
			userId: task.userId,
			taskId: task._id,
			deletedAt: null,
			status: { $in: ['pending', 'processing'] }
		});
		if (existingActive) continue;

		const reminderId = `overdue-${task._id}-${slot}`;
		const scheduledTrigger = new Date(
			task.deadlineAt.getTime() + slot * OVERDUE_FOLLOWUP_INTERVAL_MS
		);
		const channels = {
			webPush: task.channels?.webPush ?? true,
			email: task.channels?.email ?? true
		};

		const res = await remindersCol.updateOne(
			{ _id: reminderId },
			{
				$setOnInsert: {
					_id: reminderId,
					userId: task.userId,
					taskId: task._id,
					triggerAt: scheduledTrigger,
					offsetMinutes: -(slot * 360),
					channels,
					status: 'pending',
					webPushState: channels.webPush ? 'pending' : 'skipped',
					emailState: channels.email ? 'pending' : 'skipped',
					processingAt: null,
					attemptCount: 0,
					sentAt: null,
					lastError: null,
					deletedAt: null,
					createdAt: now,
					updatedAt: now
				}
			},
			{ upsert: true }
		);
		if ('upsertedCount' in res && res.upsertedCount > 0) {
			enqueued += 1;
		}
	}

	return enqueued;
}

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

	const userFilters: Array<Record<string, unknown>> = [{ id: userId }, { _id: userId }];
	if (ObjectId.isValid(userId)) {
		userFilters.push({ _id: new ObjectId(userId) });
	}
	const userDoc = await db
		.collection<{ _id?: unknown; id?: string; email?: string }>('user')
		.findOne({ $or: userFilters });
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
	await enqueueOverdueFollowUpReminders(db, now, options.userIdFilter);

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

		const shouldSendPush =
			claimed.channels.webPush &&
			(claimed.webPushState === 'pending' || claimed.webPushState === 'failed');
		const shouldSendEmail =
			claimed.channels.email &&
			(claimed.emailState === 'pending' || claimed.emailState === 'failed');

		const { payload: pushPayload, overdueLabel } = buildReminderPushCopy(task, timezone, now);

		// Dispatch Web Push and Email concurrently so a slow/failing push never blocks email delivery
		const [pushOutcome, emailOutcome] = await Promise.all([
			shouldSendPush ? sendPushFn(claimed.userId, pushPayload) : Promise.resolve(null),
			shouldSendEmail && recipientEmail
				? sendEmailFn({
						userId: claimed.userId,
						toEmail: recipientEmail,
						taskId: task._id,
						taskTitle: task.title,
						taskDescription: task.description,
						priority: task.priority,
						status: task.status,
						deadlineAt: task.deadlineAt,
						timezone,
						overdueLabel
					})
				: Promise.resolve(null)
		]);

		if (shouldSendPush && pushOutcome) {
			pushDeliveredCount = pushOutcome.delivered;
			if (pushOutcome.delivered > 0) {
				nextWebPushState = 'sent';
			} else if (pushOutcome.attempted === 0 && !pushOutcome.error) {
				nextWebPushState = 'skipped';
			} else {
				nextWebPushState = 'failed';
				if (pushOutcome.error) errors.push(`Push: ${pushOutcome.error}`);
			}
		} else if (!claimed.channels.webPush) {
			nextWebPushState = 'skipped';
		}

		if (shouldSendEmail) {
			if (!recipientEmail || !emailOutcome) {
				nextEmailState = 'skipped';
			} else if (emailOutcome.ok) {
				nextEmailState = 'sent';
			} else {
				nextEmailState = 'failed';
				errors.push(`Email: ${emailOutcome.error}`);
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
	const [pushRes, emailRes] = await Promise.all([
		sendPushFn(userId, {
			title: 'Reminder: FocusFlow Test Alert',
			body: 'Push notifications and email alerts are active on this device.',
			url: '/notifications',
			tag: 'focusflow-test-alert'
		}),
		recipientEmail
			? sendEmailFn({
					toEmail: recipientEmail,
					taskId: 'test-alert',
					taskTitle: 'FocusFlow Test Notification',
					taskDescription:
						'This test verified live Web Push, Gmail SMTP delivery, and real-time in-app alerts without adding any task to your schedule.',
					priority: 'high',
					status: 'in_progress',
					deadlineAt: null,
					timezone
				})
			: Promise.resolve(null)
	]);

	let webPushStatus: NotificationLogDocument['webPushStatus'] = 'skipped';
	if (pushRes.delivered > 0) {
		webPushStatus = 'sent';
	} else if (pushRes.attempted > 0 || pushRes.error) {
		webPushStatus = 'failed';
		if (pushRes.error) errors.push(`Push: ${pushRes.error}`);
	}

	let emailStatus: NotificationLogDocument['emailStatus'] = 'skipped';
	if (emailRes) {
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
