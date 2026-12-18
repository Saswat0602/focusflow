import type { ClientSession, Db, MongoClient } from 'mongodb';
import {
	advanceAnchoredDate,
	applyTaskStatusTransition,
	buildRecurrenceAnchor,
	resolveReminderSpecs,
	type ChannelDeliveryState,
	type CreateTaskInput,
	type NotificationChannels,
	type RecurrenceAnchor,
	type ReminderDto,
	type ReminderStatus,
	type TaskDto,
	type TaskHorizon,
	type TaskPriority,
	type TaskRepeat,
	type TaskStatus,
	type UpdateTaskInput
} from '#lib/domain/task.ts';
import { clampClientTimestamp } from '#lib/domain/time-buckets.ts';
import { getDb, getMongoClient } from '#lib/server/db/client.ts';
import { ensureIndexes } from '#lib/server/db/indexes.ts';

export interface TaskDocument {
	_id: string;
	userId: string;
	title: string;
	description: string;
	status: TaskStatus;
	priority: TaskPriority;
	horizon: TaskHorizon;
	scheduledAt: Date | null;
	deadlineAt: Date | null;
	estimatedMinutes: number | null;
	startedAt: Date | null;
	activeRunStartedAt: Date | null;
	loggedSeconds: number;
	completedAt: Date | null;
	repeat: TaskRepeat;
	repeatSeriesId: string | null;
	repeatSourceId: string | null;
	spawnedNextTaskId: string | null;
	recurrenceAnchor: RecurrenceAnchor | null;
	channels: NotificationChannels;
	version: number;
	idempotencyKey: string | null;
	deletedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface TaskReminderDocument {
	_id: string;
	userId: string;
	taskId: string;
	triggerAt: Date;
	offsetMinutes: number | null;
	channels: NotificationChannels;
	status: ReminderStatus;
	webPushState: ChannelDeliveryState;
	emailState: ChannelDeliveryState;
	processingAt: Date | null;
	attemptCount: number;
	sentAt: Date | null;
	lastError: string | null;
	deletedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
}

interface MutationReceiptDocument {
	_id: string;
	userId: string;
	mutationId: string;
	taskId: string;
	taskSnapshot: TaskDto;
	createdAt: Date;
}

export type UpdateTaskResult =
	| { kind: 'ok'; task: TaskDto; spawnedNextTask: TaskDto | null }
	| { kind: 'not_found' }
	| { kind: 'conflict'; latest: TaskDto };

export interface RepoDeps {
	db: Db;
	client: MongoClient;
}

export function escapeRegex(raw: string): string {
	return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function reminderToDto(doc: TaskReminderDocument): ReminderDto {
	return {
		id: doc._id,
		triggerAt: doc.triggerAt.toISOString(),
		offsetMinutes: doc.offsetMinutes,
		channels: doc.channels,
		status: doc.status,
		webPushState: doc.webPushState,
		emailState: doc.emailState,
		sentAt: doc.sentAt ? doc.sentAt.toISOString() : null
	};
}

export function taskToDto(doc: TaskDocument, reminders: readonly TaskReminderDocument[]): TaskDto {
	return {
		id: doc._id,
		userId: doc.userId,
		title: doc.title,
		description: doc.description,
		status: doc.status,
		priority: doc.priority,
		horizon: doc.horizon,
		scheduledAt: doc.scheduledAt ? doc.scheduledAt.toISOString() : null,
		deadlineAt: doc.deadlineAt ? doc.deadlineAt.toISOString() : null,
		estimatedMinutes: doc.estimatedMinutes,
		startedAt: doc.startedAt ? doc.startedAt.toISOString() : null,
		activeRunStartedAt: doc.activeRunStartedAt ? doc.activeRunStartedAt.toISOString() : null,
		loggedSeconds: doc.loggedSeconds,
		completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
		repeat: doc.repeat,
		repeatSeriesId: doc.repeatSeriesId,
		repeatSourceId: doc.repeatSourceId,
		spawnedNextTaskId: doc.spawnedNextTaskId,
		recurrenceAnchor: doc.recurrenceAnchor,
		channels: doc.channels,
		reminders: [...reminders]
			.sort((a, b) => a.triggerAt.getTime() - b.triggerAt.getTime())
			.map(reminderToDto),
		version: doc.version,
		deletedAt: doc.deletedAt ? doc.deletedAt.toISOString() : null,
		createdAt: doc.createdAt.toISOString(),
		updatedAt: doc.updatedAt.toISOString()
	};
}

async function resolveDeps(deps?: RepoDeps): Promise<RepoDeps> {
	if (deps) return deps;
	const [db, client] = await Promise.all([getDb(), getMongoClient()]);
	await ensureIndexes(db);
	return { db, client };
}

async function runInTransaction<T>(
	client: MongoClient,
	work: (session?: ClientSession) => Promise<T>
): Promise<T> {
	const session = client.startSession();
	try {
		let output!: T;
		await session.withTransaction(async () => {
			output = await work(session);
		});
		return output;
	} finally {
		await session.endSession();
	}
}

function isDuplicateKeyError(err: unknown): boolean {
	return typeof err === 'object' && err !== null && 'code' in err && err.code === 11000;
}

export async function listTasks(
	userId: string,
	options: {
		search?: string;
		status?: TaskStatus;
		priority?: TaskPriority;
		limit?: number;
		offset?: number;
		includeTotal?: boolean;
	} = {},
	depsOverride?: RepoDeps
): Promise<{ tasks: TaskDto[]; total: number }> {
	const { db } = await resolveDeps(depsOverride);
	const tasksCol = db.collection<TaskDocument>('tasks');
	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');

	const filter: Record<string, unknown> = { userId, deletedAt: null };
	if (options.status) filter.status = options.status;
	if (options.priority) filter.priority = options.priority;

	const search = options.search?.trim();
	if (search) {
		const pattern = new RegExp(escapeRegex(search.slice(0, 120)), 'i');
		filter.$or = [{ title: pattern }, { description: pattern }];
	}

	const limit = Math.min(500, Math.max(1, options.limit ?? 200));
	const offset = Math.max(0, options.offset ?? 0);
	const includeTotal = options.includeTotal ?? true;

	const docsPromise = tasksCol
		.find(filter)
		.sort({ updatedAt: -1, _id: 1 })
		.skip(offset)
		.limit(limit)
		.toArray();
	const [docs, total] = await Promise.all([
		docsPromise,
		includeTotal ? tasksCol.countDocuments(filter) : Promise.resolve(-1)
	]);

	if (docs.length === 0) {
		return { tasks: [], total };
	}

	const taskIds = docs.map((d) => d._id);
	const reminderDocs = await remindersCol
		.find({ userId, taskId: { $in: taskIds }, deletedAt: null })
		.toArray();

	const byTask = new Map<string, TaskReminderDocument[]>();
	for (const r of reminderDocs) {
		const list = byTask.get(r.taskId) ?? [];
		list.push(r);
		byTask.set(r.taskId, list);
	}

	return {
		tasks: docs.map((d) => taskToDto(d, byTask.get(d._id) ?? [])),
		total
	};
}

export async function getTaskById(
	userId: string,
	taskId: string,
	depsOverride?: RepoDeps
): Promise<TaskDto | null> {
	const { db } = await resolveDeps(depsOverride);
	const doc = await db.collection<TaskDocument>('tasks').findOne({
		_id: taskId,
		userId,
		deletedAt: null
	});
	if (!doc) return null;

	const reminders = await db
		.collection<TaskReminderDocument>('task_reminders')
		.find({ userId, taskId: doc._id, deletedAt: null })
		.toArray();
	return taskToDto(doc, reminders);
}

export async function createTask(
	userId: string,
	input: CreateTaskInput,
	timezone: string,
	depsOverride?: RepoDeps
): Promise<TaskDto> {
	const { db, client } = await resolveDeps(depsOverride);
	const tasksCol = db.collection<TaskDocument>('tasks');
	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');

	if (input.idempotencyKey) {
		const existing = await tasksCol.findOne({
			userId,
			idempotencyKey: input.idempotencyKey,
			deletedAt: null
		});
		if (existing) {
			const existingRems = await remindersCol
				.find({ userId, taskId: existing._id, deletedAt: null })
				.toArray();
			return taskToDto(existing, existingRems);
		}
	}

	const nowMs = clampClientTimestamp(input.clientTimestamp, Date.now());
	const now = new Date(nowMs);
	const taskId = input.id ?? crypto.randomUUID();

	const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
	const deadlineAt = input.deadlineAt ? new Date(input.deadlineAt) : null;
	const transition = applyTaskStatusTransition(
		{
			status: 'not_started',
			startedAt: null,
			activeRunStartedAt: null,
			loggedSeconds: 0,
			completedAt: null
		},
		input.status,
		nowMs
	);

	const anchorRef = deadlineAt ?? scheduledAt;
	const recurrenceAnchor =
		input.repeat !== 'none' && anchorRef
			? buildRecurrenceAnchor(anchorRef.toISOString(), timezone)
			: null;

	const doc: TaskDocument = {
		_id: taskId,
		userId,
		title: input.title,
		description: input.description,
		status: transition.status,
		priority: input.priority,
		horizon: input.horizon,
		scheduledAt,
		deadlineAt,
		estimatedMinutes: input.estimatedMinutes,
		startedAt: transition.startedAt ? new Date(transition.startedAt) : null,
		activeRunStartedAt: transition.activeRunStartedAt
			? new Date(transition.activeRunStartedAt)
			: null,
		loggedSeconds: transition.loggedSeconds,
		completedAt: transition.completedAt ? new Date(transition.completedAt) : null,
		repeat: input.repeat,
		repeatSeriesId: input.repeat !== 'none' ? crypto.randomUUID() : null,
		repeatSourceId: null,
		spawnedNextTaskId: null,
		recurrenceAnchor,
		channels: input.channels,
		version: 1,
		idempotencyKey: input.idempotencyKey ?? null,
		deletedAt: null,
		createdAt: now,
		updatedAt: now
	};

	const specs = resolveReminderSpecs(input.reminders, deadlineAt, input.channels);
	const reminderDocs: TaskReminderDocument[] = specs.map((spec) => ({
		_id: spec.id,
		userId,
		taskId,
		triggerAt: spec.triggerAt,
		offsetMinutes: spec.offsetMinutes,
		channels: spec.channels,
		status: transition.status === 'completed' ? 'cancelled' : 'pending',
		webPushState: spec.channels.webPush ? 'pending' : 'skipped',
		emailState: spec.channels.email ? 'pending' : 'skipped',
		processingAt: null,
		attemptCount: 0,
		sentAt: null,
		lastError: null,
		deletedAt: null,
		createdAt: now,
		updatedAt: now
	}));

	try {
		await runInTransaction(client, async (session) => {
			await tasksCol.insertOne(doc, session ? { session } : undefined);
			if (reminderDocs.length > 0) {
				await remindersCol.insertMany(reminderDocs, session ? { session } : undefined);
			}
		});
	} catch (err) {
		if (input.idempotencyKey && isDuplicateKeyError(err)) {
			const existing = await tasksCol.findOne({
				userId,
				idempotencyKey: input.idempotencyKey,
				deletedAt: null
			});
			if (existing) {
				const existingRems = await remindersCol
					.find({ userId, taskId: existing._id, deletedAt: null })
					.toArray();
				return taskToDto(existing, existingRems);
			}
		}
		throw err;
	}

	return taskToDto(doc, reminderDocs);
}

export async function updateTask(
	userId: string,
	taskId: string,
	input: UpdateTaskInput,
	timezone: string,
	depsOverride?: RepoDeps
): Promise<UpdateTaskResult> {
	const { db, client } = await resolveDeps(depsOverride);
	const tasksCol = db.collection<TaskDocument>('tasks');
	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');
	const receiptsCol = db.collection<MutationReceiptDocument>('mutation_receipts');

	if (input.mutationId) {
		const receipt = await receiptsCol.findOne({ userId, mutationId: input.mutationId });
		if (receipt) {
			return { kind: 'ok', task: receipt.taskSnapshot, spawnedNextTask: null };
		}
	}

	return runInTransaction<UpdateTaskResult>(client, async (session) => {
		const sessionOpt = session ? { session } : undefined;
		const existing = await tasksCol.findOne({ _id: taskId, userId, deletedAt: null }, sessionOpt);
		if (!existing) {
			return { kind: 'not_found' };
		}

		const existingReminders = await remindersCol
			.find({ userId, taskId, deletedAt: null }, sessionOpt)
			.toArray();

		if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
			return { kind: 'conflict', latest: taskToDto(existing, existingReminders) };
		}

		const nowMs = clampClientTimestamp(input.clientTimestamp, Date.now());
		const now = new Date(nowMs);

		const nextChannels = input.channels ?? existing.channels;
		const nextScheduledAt =
			input.scheduledAt !== undefined
				? input.scheduledAt
					? new Date(input.scheduledAt)
					: null
				: existing.scheduledAt;
		let nextDeadlineAt =
			input.deadlineAt !== undefined
				? input.deadlineAt
					? new Date(input.deadlineAt)
					: null
				: existing.deadlineAt;

		const nextRepeat = input.repeat ?? existing.repeat;
		const transition =
			input.status !== undefined
				? applyTaskStatusTransition(
						{
							status: existing.status,
							startedAt: existing.startedAt ? existing.startedAt.toISOString() : null,
							activeRunStartedAt: existing.activeRunStartedAt
								? existing.activeRunStartedAt.toISOString()
								: null,
							loggedSeconds: existing.loggedSeconds,
							completedAt: existing.completedAt ? existing.completedAt.toISOString() : null
						},
						input.status,
						nowMs,
						input.offlineElapsedDeltaSeconds ?? 0
					)
				: {
						status: existing.status,
						startedAt: existing.startedAt ? existing.startedAt.toISOString() : null,
						activeRunStartedAt: existing.activeRunStartedAt
							? existing.activeRunStartedAt.toISOString()
							: null,
						loggedSeconds: existing.loggedSeconds,
						completedAt: existing.completedAt ? existing.completedAt.toISOString() : null
					};

		// Handle snooze cleanly: add fresh pending reminder without overwriting recurrenceAnchor
		let snoozeTrigger: Date | null = null;
		if (input.snoozeMinutes !== undefined) {
			snoozeTrigger = new Date(nowMs + input.snoozeMinutes * 60_000);
			if (nextDeadlineAt && snoozeTrigger.getTime() > nextDeadlineAt.getTime()) {
				nextDeadlineAt = snoozeTrigger;
			}
			if (!nextScheduledAt && !nextDeadlineAt) {
				nextDeadlineAt = snoozeTrigger;
			}
		}

		const nextAnchorRef = nextDeadlineAt ?? nextScheduledAt;
		let nextRecurrenceAnchor = existing.recurrenceAnchor;
		if (nextRepeat === 'none') {
			nextRecurrenceAnchor = null;
		} else if (
			input.deadlineAt !== undefined ||
			input.scheduledAt !== undefined ||
			input.repeat !== undefined ||
			!nextRecurrenceAnchor
		) {
			nextRecurrenceAnchor = nextAnchorRef
				? buildRecurrenceAnchor(nextAnchorRef.toISOString(), timezone)
				: null;
		}

		// Sync task_reminders cleanly outside tasks.version lock
		if (input.reminders !== undefined) {
			// Cancel unsent pending reminders; keep sent history untouched
			await remindersCol.updateMany(
				{ userId, taskId, deletedAt: null, status: { $in: ['pending', 'failed'] } },
				{ $set: { status: 'cancelled', updatedAt: now } },
				sessionOpt
			);

			const specs = resolveReminderSpecs(input.reminders, nextDeadlineAt, nextChannels);
			if (specs.length > 0) {
				await remindersCol.insertMany(
					specs.map((spec) => ({
						_id: spec.id,
						userId,
						taskId,
						triggerAt: spec.triggerAt,
						offsetMinutes: spec.offsetMinutes,
						channels: spec.channels,
						status:
							transition.status === 'completed' ? ('cancelled' as const) : ('pending' as const),
						webPushState: spec.channels.webPush ? ('pending' as const) : ('skipped' as const),
						emailState: spec.channels.email ? ('pending' as const) : ('skipped' as const),
						processingAt: null,
						attemptCount: 0,
						sentAt: null,
						lastError: null,
						deletedAt: null,
						createdAt: now,
						updatedAt: now
					})),
					sessionOpt
				);
			}
		} else if (input.deadlineAt !== undefined && nextDeadlineAt) {
			// Recompute offset-based pending/cancelled reminders when deadline shifts
			for (const rem of existingReminders) {
				if (rem.offsetMinutes !== null && rem.status !== 'sent' && rem.status !== 'processing') {
					const shifted = new Date(nextDeadlineAt.getTime() - rem.offsetMinutes * 60_000);
					const rearm = transition.status !== 'completed' && shifted.getTime() > nowMs;
					await remindersCol.updateOne(
						{ _id: rem._id, userId },
						{
							$set: {
								triggerAt: shifted,
								status: rearm ? 'pending' : rem.status,
								updatedAt: now
							}
						},
						sessionOpt
					);
				}
			}
		}

		if (snoozeTrigger) {
			await remindersCol.updateMany(
				{ userId, taskId, deletedAt: null, status: 'pending', triggerAt: { $lte: now } },
				{ $set: { status: 'cancelled', updatedAt: now } },
				sessionOpt
			);
			await remindersCol.insertOne(
				{
					_id: crypto.randomUUID(),
					userId,
					taskId,
					triggerAt: snoozeTrigger,
					offsetMinutes: null,
					channels: nextChannels,
					status: transition.status === 'completed' ? 'cancelled' : 'pending',
					webPushState: nextChannels.webPush ? 'pending' : 'skipped',
					emailState: nextChannels.email ? 'pending' : 'skipped',
					processingAt: null,
					attemptCount: 0,
					sentAt: null,
					lastError: null,
					deletedAt: null,
					createdAt: now,
					updatedAt: now
				},
				sessionOpt
			);
		}

		// Status transition effects on reminders
		if (transition.status === 'completed' && existing.status !== 'completed') {
			await remindersCol.updateMany(
				{ userId, taskId, deletedAt: null, status: 'pending' },
				{ $set: { status: 'cancelled', updatedAt: now } },
				sessionOpt
			);
		} else if (existing.status === 'completed' && transition.status !== 'completed') {
			// Reopening only re-arms cancelled reminders strictly in the future
			await remindersCol.updateMany(
				{ userId, taskId, deletedAt: null, status: 'cancelled', triggerAt: { $gt: now } },
				{ $set: { status: 'pending', updatedAt: now } },
				sessionOpt
			);
		}

		// Atomic recurring occurrence generation (only once per parent completion)
		let spawnedNextTask: TaskDto | null = null;
		let nextSpawnedId = existing.spawnedNextTaskId;

		if (
			existing.status !== 'completed' &&
			transition.status === 'completed' &&
			nextRepeat !== 'none' &&
			!existing.spawnedNextTaskId
		) {
			const existingChild = await tasksCol.findOne(
				{ userId, repeatSourceId: existing._id, deletedAt: null },
				sessionOpt
			);
			if (existingChild) {
				nextSpawnedId = existingChild._id;
			} else {
				const childId = crypto.randomUUID();
				const baseDate = nextDeadlineAt ?? nextScheduledAt ?? now;
				const nextBaseDate = advanceAnchoredDate(
					baseDate.toISOString(),
					nextRepeat,
					nextRecurrenceAnchor,
					timezone
				);

				let childDeadline: Date | null = null;
				let childScheduled: Date | null = null;
				if (nextDeadlineAt && nextScheduledAt) {
					const spanMs = nextDeadlineAt.getTime() - nextScheduledAt.getTime();
					childDeadline = nextBaseDate;
					childScheduled = new Date(nextBaseDate.getTime() - spanMs);
				} else if (nextDeadlineAt) {
					childDeadline = nextBaseDate;
				} else {
					childScheduled = nextBaseDate;
				}

				const childDoc: TaskDocument = {
					_id: childId,
					userId,
					title: input.title ?? existing.title,
					description: input.description ?? existing.description,
					status: 'not_started',
					priority: input.priority ?? existing.priority,
					horizon: input.horizon ?? existing.horizon,
					scheduledAt: childScheduled,
					deadlineAt: childDeadline,
					estimatedMinutes:
						input.estimatedMinutes !== undefined
							? input.estimatedMinutes
							: existing.estimatedMinutes,
					startedAt: null,
					activeRunStartedAt: null,
					loggedSeconds: 0,
					completedAt: null,
					repeat: nextRepeat,
					repeatSeriesId: existing.repeatSeriesId ?? crypto.randomUUID(),
					repeatSourceId: existing._id,
					spawnedNextTaskId: null,
					recurrenceAnchor: nextRecurrenceAnchor,
					channels: nextChannels,
					version: 1,
					idempotencyKey: null,
					deletedAt: null,
					createdAt: now,
					updatedAt: now
				};

				const offsetReminders = existingReminders.filter((r) => r.offsetMinutes !== null);
				const childReminders: TaskReminderDocument[] =
					childDeadline && offsetReminders.length > 0
						? offsetReminders.map((rem) => ({
								_id: crypto.randomUUID(),
								userId,
								taskId: childId,
								triggerAt: new Date(childDeadline.getTime() - (rem.offsetMinutes ?? 0) * 60_000),
								offsetMinutes: rem.offsetMinutes,
								channels: rem.channels,
								status: 'pending',
								webPushState: rem.channels.webPush ? 'pending' : 'skipped',
								emailState: rem.channels.email ? 'pending' : 'skipped',
								processingAt: null,
								attemptCount: 0,
								sentAt: null,
								lastError: null,
								deletedAt: null,
								createdAt: now,
								updatedAt: now
							}))
						: [];

				await tasksCol.insertOne(childDoc, sessionOpt);
				if (childReminders.length > 0) {
					await remindersCol.insertMany(childReminders, sessionOpt);
				}
				nextSpawnedId = childId;
				spawnedNextTask = taskToDto(childDoc, childReminders);
			}
		}

		const updatedFields: Partial<TaskDocument> = {
			title: input.title ?? existing.title,
			description: input.description ?? existing.description,
			status: transition.status,
			priority: input.priority ?? existing.priority,
			horizon: input.horizon ?? existing.horizon,
			scheduledAt: nextScheduledAt,
			deadlineAt: nextDeadlineAt,
			estimatedMinutes:
				input.estimatedMinutes !== undefined ? input.estimatedMinutes : existing.estimatedMinutes,
			startedAt: transition.startedAt ? new Date(transition.startedAt) : null,
			activeRunStartedAt: transition.activeRunStartedAt
				? new Date(transition.activeRunStartedAt)
				: null,
			loggedSeconds: transition.loggedSeconds,
			completedAt: transition.completedAt ? new Date(transition.completedAt) : null,
			repeat: nextRepeat,
			repeatSeriesId:
				nextRepeat !== 'none' ? (existing.repeatSeriesId ?? crypto.randomUUID()) : null,
			spawnedNextTaskId: nextSpawnedId,
			recurrenceAnchor: nextRecurrenceAnchor,
			channels: nextChannels,
			version: existing.version + 1,
			updatedAt: now
		};

		const updatedDoc = await tasksCol.findOneAndUpdate(
			{ _id: taskId, userId, deletedAt: null, version: existing.version },
			{ $set: updatedFields },
			{ returnDocument: 'after', ...(sessionOpt ?? {}) }
		);

		if (!updatedDoc) {
			const fresh = await tasksCol.findOne({ _id: taskId, userId, deletedAt: null }, sessionOpt);
			if (!fresh) return { kind: 'not_found' };
			const freshRems = await remindersCol
				.find({ userId, taskId, deletedAt: null }, sessionOpt)
				.toArray();
			return { kind: 'conflict', latest: taskToDto(fresh, freshRems) };
		}

		const refreshedReminders = await remindersCol
			.find({ userId, taskId, deletedAt: null }, sessionOpt)
			.toArray();
		const dto = taskToDto(updatedDoc, refreshedReminders);

		if (input.mutationId) {
			await receiptsCol.insertOne(
				{
					_id: crypto.randomUUID(),
					userId,
					mutationId: input.mutationId,
					taskId,
					taskSnapshot: dto,
					createdAt: now
				},
				sessionOpt
			);
		}

		return { kind: 'ok', task: dto, spawnedNextTask };
	});
}

export async function softDeleteTask(
	userId: string,
	taskId: string,
	mutationId?: string,
	depsOverride?: RepoDeps
): Promise<TaskDto | null> {
	const { db, client } = await resolveDeps(depsOverride);
	const tasksCol = db.collection<TaskDocument>('tasks');
	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');
	const receiptsCol = db.collection<MutationReceiptDocument>('mutation_receipts');

	if (mutationId) {
		const receipt = await receiptsCol.findOne({ userId, mutationId });
		if (receipt) return receipt.taskSnapshot;
	}

	return runInTransaction(client, async (session) => {
		const sessionOpt = session ? { session } : undefined;
		const now = new Date();
		const deleted = await tasksCol.findOneAndUpdate(
			{ _id: taskId, userId, deletedAt: null },
			{ $set: { deletedAt: now, updatedAt: now }, $inc: { version: 1 } },
			{ returnDocument: 'after', ...(sessionOpt ?? {}) }
		);
		if (!deleted) return null;

		await remindersCol.updateMany(
			{ userId, taskId, deletedAt: null },
			{ $set: { deletedAt: now, status: 'cancelled', updatedAt: now } },
			sessionOpt
		);

		const rems = await remindersCol.find({ userId, taskId }, sessionOpt).toArray();
		const dto = taskToDto(deleted, rems);

		if (mutationId) {
			await receiptsCol.insertOne(
				{
					_id: crypto.randomUUID(),
					userId,
					mutationId,
					taskId,
					taskSnapshot: dto,
					createdAt: now
				},
				sessionOpt
			);
		}

		return dto;
	});
}

export async function restoreTask(
	userId: string,
	taskId: string,
	depsOverride?: RepoDeps
): Promise<TaskDto | null> {
	const { db, client } = await resolveDeps(depsOverride);
	const tasksCol = db.collection<TaskDocument>('tasks');
	const remindersCol = db.collection<TaskReminderDocument>('task_reminders');

	return runInTransaction(client, async (session) => {
		const sessionOpt = session ? { session } : undefined;
		const now = new Date();
		const restored = await tasksCol.findOneAndUpdate(
			{ _id: taskId, userId, deletedAt: { $ne: null } },
			{ $set: { deletedAt: null, updatedAt: now }, $inc: { version: 1 } },
			{ returnDocument: 'after', ...(sessionOpt ?? {}) }
		);
		if (!restored) return null;

		await remindersCol.updateMany(
			{ userId, taskId },
			{ $set: { deletedAt: null, updatedAt: now } },
			sessionOpt
		);

		if (restored.status !== 'completed') {
			await remindersCol.updateMany(
				{ userId, taskId, status: 'cancelled', triggerAt: { $gt: now } },
				{ $set: { status: 'pending', updatedAt: now } },
				sessionOpt
			);
		}

		const rems = await remindersCol.find({ userId, taskId, deletedAt: null }, sessionOpt).toArray();
		return taskToDto(restored, rems);
	});
}
