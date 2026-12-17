import { z } from 'zod';
import { TZDate } from '@date-fns/tz';
import { addDays, addWeeks, getDaysInMonth } from 'date-fns';

export const TASK_STATUSES = ['not_started', 'in_progress', 'paused', 'completed'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_HORIZONS = ['today', 'week', 'month'] as const;
export type TaskHorizon = (typeof TASK_HORIZONS)[number];

export const TASK_REPEATS = ['none', 'daily', 'weekly', 'monthly'] as const;
export type TaskRepeat = (typeof TASK_REPEATS)[number];

export const REMINDER_STATUSES = ['pending', 'processing', 'sent', 'failed', 'cancelled'] as const;
export type ReminderStatus = (typeof REMINDER_STATUSES)[number];

export const CHANNEL_DELIVERY_STATES = ['pending', 'sent', 'failed', 'skipped'] as const;
export type ChannelDeliveryState = (typeof CHANNEL_DELIVERY_STATES)[number];

export interface NotificationChannels {
	webPush: boolean;
	email: boolean;
}

export interface RecurrenceAnchor {
	localTime: string; // "HH:mm"
	dayOfMonth?: number;
	weekday?: number;
}

export interface ReminderDto {
	id: string;
	triggerAt: string;
	offsetMinutes: number | null;
	channels: NotificationChannels;
	status: ReminderStatus;
	webPushState: ChannelDeliveryState;
	emailState: ChannelDeliveryState;
	sentAt: string | null;
}

export interface TaskDto {
	id: string;
	userId: string;
	title: string;
	description: string;
	status: TaskStatus;
	priority: TaskPriority;
	horizon: TaskHorizon;
	scheduledAt: string | null;
	deadlineAt: string | null;
	estimatedMinutes: number | null;
	startedAt: string | null;
	activeRunStartedAt: string | null;
	loggedSeconds: number;
	completedAt: string | null;
	repeat: TaskRepeat;
	repeatSeriesId: string | null;
	repeatSourceId: string | null;
	spawnedNextTaskId: string | null;
	recurrenceAnchor: RecurrenceAnchor | null;
	channels: NotificationChannels;
	reminders: ReminderDto[];
	version: number;
	deletedAt: string | null;
	createdAt: string;
	updatedAt: string;
}

export const NotificationChannelsSchema = z.object({
	webPush: z.boolean().default(true),
	email: z.boolean().default(true)
});

export const ReminderInputSchema = z
	.object({
		id: z.uuid().optional(),
		triggerAt: z.iso.datetime({ offset: true }).nullable().optional(),
		offsetMinutes: z.number().int().min(0).max(43200).nullable().optional(),
		channels: NotificationChannelsSchema.optional()
	})
	.refine((r) => Boolean(r.triggerAt) || r.offsetMinutes !== null, {
		message: 'Reminder must specify triggerAt or offsetMinutes'
	});

export type ReminderInput = z.infer<typeof ReminderInputSchema>;

export const CreateTaskSchema = z.object({
	id: z.uuid().optional(),
	title: z.string().trim().min(1, 'Task title is required').max(200),
	description: z.string().trim().max(5000).optional().default(''),
	status: z.enum(TASK_STATUSES).optional().default('not_started'),
	priority: z.enum(TASK_PRIORITIES).optional().default('medium'),
	horizon: z.enum(TASK_HORIZONS).optional().default('today'),
	scheduledAt: z.iso.datetime({ offset: true }).nullable().optional().default(null),
	deadlineAt: z.iso.datetime({ offset: true }).nullable().optional().default(null),
	estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional().default(null),
	repeat: z.enum(TASK_REPEATS).optional().default('none'),
	channels: NotificationChannelsSchema.optional().default({ webPush: true, email: true }),
	reminders: z.array(ReminderInputSchema).max(5).optional().default([]),
	idempotencyKey: z.string().trim().min(1).max(128).optional(),
	clientTimestamp: z.iso.datetime({ offset: true }).optional()
});

export type CreateTaskInput = z.infer<typeof CreateTaskSchema>;

export const UpdateTaskSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	description: z.string().trim().max(5000).optional(),
	status: z.enum(TASK_STATUSES).optional(),
	priority: z.enum(TASK_PRIORITIES).optional(),
	horizon: z.enum(TASK_HORIZONS).optional(),
	scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
	deadlineAt: z.iso.datetime({ offset: true }).nullable().optional(),
	estimatedMinutes: z.number().int().min(1).max(10080).nullable().optional(),
	repeat: z.enum(TASK_REPEATS).optional(),
	channels: NotificationChannelsSchema.optional(),
	reminders: z.array(ReminderInputSchema).max(5).optional(),
	snoozeMinutes: z.number().int().min(1).max(10080).optional(),
	expectedVersion: z.number().int().min(1).optional(),
	mutationId: z.string().trim().min(1).max(128).optional(),
	clientTimestamp: z.iso.datetime({ offset: true }).optional(),
	offlineElapsedDeltaSeconds: z.number().int().min(0).max(86400).optional()
});

export type UpdateTaskInput = z.infer<typeof UpdateTaskSchema>;

export function isValidIanaTimeZone(tz: string): boolean {
	try {
		Intl.DateTimeFormat(undefined, { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

export function normalizeTimeZone(tz: string | null | undefined, fallback = 'UTC'): string {
	if (!tz) return fallback;
	const trimmed = tz.trim();
	return isValidIanaTimeZone(trimmed) ? trimmed : fallback;
}

export interface StatusTransitionState {
	status: TaskStatus;
	startedAt: string | null;
	activeRunStartedAt: string | null;
	loggedSeconds: number;
	completedAt: string | null;
}

/**
 * Pure deterministic status & timer state transition machine.
 */
export function applyTaskStatusTransition(
	current: StatusTransitionState,
	nextStatus: TaskStatus,
	atMs: number,
	offlineElapsedDeltaSeconds = 0
): StatusTransitionState {
	const atIso = new Date(atMs).toISOString();
	let loggedSeconds = Math.max(0, current.loggedSeconds);
	let activeRunStartedAt = current.activeRunStartedAt;
	let startedAt = current.startedAt;
	let completedAt = current.completedAt;

	// Flush active running timer whenever leaving 'in_progress'
	if (current.status === 'in_progress' && nextStatus !== 'in_progress') {
		if (activeRunStartedAt) {
			const startMs = new Date(activeRunStartedAt).getTime();
			const delta = Math.max(0, Math.floor((atMs - startMs) / 1000));
			loggedSeconds += Math.max(delta, offlineElapsedDeltaSeconds);
		} else if (offlineElapsedDeltaSeconds > 0) {
			loggedSeconds += offlineElapsedDeltaSeconds;
		}
		activeRunStartedAt = null;
	} else if (offlineElapsedDeltaSeconds > 0 && nextStatus === 'completed') {
		loggedSeconds += offlineElapsedDeltaSeconds;
	}

	if (nextStatus === 'in_progress') {
		startedAt = startedAt ?? atIso;
		if (current.status !== 'in_progress') {
			activeRunStartedAt = atIso;
		}
		completedAt = null;
	} else if (nextStatus === 'paused') {
		completedAt = null;
	} else if (nextStatus === 'not_started') {
		completedAt = null;
	} else if (nextStatus === 'completed') {
		completedAt = atIso;
	}

	return {
		status: nextStatus,
		startedAt,
		activeRunStartedAt,
		loggedSeconds,
		completedAt
	};
}

export function buildRecurrenceAnchor(
	referenceIso: string | null,
	timezone: string
): RecurrenceAnchor | null {
	if (!referenceIso) return null;
	const tz = normalizeTimeZone(timezone);
	const zoned = new TZDate(new Date(referenceIso), tz);
	const hh = String(zoned.getHours()).padStart(2, '0');
	const mm = String(zoned.getMinutes()).padStart(2, '0');
	return {
		localTime: `${hh}:${mm}`,
		dayOfMonth: zoned.getDate(),
		weekday: zoned.getDay()
	};
}

/**
 * Advances an anchored timestamp by 1 cycle in the user's IANA timezone,
 * preserving local wall-clock time across DST and month-end clamping.
 */
export function advanceAnchoredDate(
	baseIso: string,
	repeat: Exclude<TaskRepeat, 'none'>,
	anchor: RecurrenceAnchor | null,
	timezone: string
): Date {
	const tz = normalizeTimeZone(timezone);
	const baseZoned = new TZDate(new Date(baseIso), tz);
	const [hh, mm] = (anchor?.localTime ?? '').split(':').map((n) => Number.parseInt(n, 10));
	const targetHour = Number.isFinite(hh) ? hh : baseZoned.getHours();
	const targetMin = Number.isFinite(mm) ? mm : baseZoned.getMinutes();

	let nextZoned: TZDate;
	if (repeat === 'daily') {
		nextZoned = addDays(baseZoned, 1);
	} else if (repeat === 'weekly') {
		nextZoned = addWeeks(baseZoned, 1);
	} else {
		// Monthly: anchor day clamping prevents Feb 28 -> Mar 28 permanent drift
		const anchorDay = anchor?.dayOfMonth ?? baseZoned.getDate();
		const targetMonthStart = new TZDate(baseZoned.getFullYear(), baseZoned.getMonth() + 1, 1, tz);
		const clampedDay = Math.min(anchorDay, getDaysInMonth(targetMonthStart));
		nextZoned = new TZDate(
			targetMonthStart.getFullYear(),
			targetMonthStart.getMonth(),
			clampedDay,
			targetHour,
			targetMin,
			0,
			0,
			tz
		);
		return new Date(nextZoned.getTime());
	}

	const adjusted = new TZDate(
		nextZoned.getFullYear(),
		nextZoned.getMonth(),
		nextZoned.getDate(),
		targetHour,
		targetMin,
		0,
		0,
		tz
	);
	return new Date(adjusted.getTime());
}

export interface ResolvedReminderSpec {
	id: string;
	triggerAt: Date;
	offsetMinutes: number | null;
	channels: NotificationChannels;
}

/**
 * Resolves explicit or deadline-offset reminder inputs into deduplicated UTC trigger specs.
 */
export function resolveReminderSpecs(
	inputs: readonly ReminderInput[],
	deadlineAt: Date | null,
	defaultChannels: NotificationChannels,
	createId: () => string = () => crypto.randomUUID()
): ResolvedReminderSpec[] {
	const specs: ResolvedReminderSpec[] = [];
	const seenTimestamps = new Set<number>();

	for (const item of inputs) {
		let triggerAt: Date | null = null;
		const offsetMinutes = item.offsetMinutes ?? null;

		if (offsetMinutes !== null && deadlineAt) {
			triggerAt = new Date(deadlineAt.getTime() - offsetMinutes * 60_000);
		} else if (item.triggerAt) {
			triggerAt = new Date(item.triggerAt);
		}

		if (!triggerAt || Number.isNaN(triggerAt.getTime())) continue;

		const bucketSec = Math.floor(triggerAt.getTime() / 1000);
		if (seenTimestamps.has(bucketSec)) continue;
		seenTimestamps.add(bucketSec);

		specs.push({
			id: item.id ?? createId(),
			triggerAt,
			offsetMinutes,
			channels: item.channels ?? defaultChannels
		});
	}

	return specs.sort((a, b) => a.triggerAt.getTime() - b.triggerAt.getTime());
}
