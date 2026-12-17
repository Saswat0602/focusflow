import { TZDate } from '@date-fns/tz';
import {
	addDays,
	addMonths,
	addWeeks,
	endOfDay,
	endOfMonth,
	endOfWeek,
	startOfDay,
	startOfMonth,
	startOfWeek
} from 'date-fns';
import { normalizeTimeZone, type TaskDto, type TaskStatus } from './task.ts';

export interface TimezoneBounds {
	timezone: string;
	startOfTodayMs: number;
	endOfTodayMs: number;
	startOfWeekMs: number;
	endOfWeekMs: number;
	startOfMonthMs: number;
	endOfMonthMs: number;
	todayKey: string;
}

export interface BucketMetrics {
	total: number;
	completed: number;
	active: number;
}

export interface TaskBuckets {
	today: TaskDto[];
	week: TaskDto[];
	month: TaskDto[];
	overdue: TaskDto[];
	metrics: {
		today: BucketMetrics;
		week: BucketMetrics;
		month: BucketMetrics;
	};
}

export interface CountdownDisplay {
	label: string;
	isOverdue: boolean;
	urgency: 'none' | 'normal' | 'soon' | 'overdue' | 'done';
	remainingMs: number | null;
}

/**
 * Clamps offline client timestamps to [serverNow - 24h, serverNow + 60s] against clock skew.
 */
export function clampClientTimestamp(clientIso: string | undefined, serverNowMs: number): number {
	if (!clientIso) return serverNowMs;
	const parsed = new Date(clientIso).getTime();
	if (Number.isNaN(parsed)) return serverNowMs;
	const minAllowed = serverNowMs - 24 * 60 * 60 * 1000;
	const maxAllowed = serverNowMs + 60 * 1000;
	return Math.min(maxAllowed, Math.max(minAllowed, parsed));
}

export function formatLocalDateKey(date: Date | number, timezone: string): string {
	const tz = normalizeTimeZone(timezone);
	const z = new TZDate(typeof date === 'number' ? new Date(date) : date, tz);
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${z.getFullYear()}-${pad(z.getMonth() + 1)}-${pad(z.getDate())}`;
}

/**
 * Computes canonical calendar boundaries in the user's IANA timezone (Monday-Sunday weeks).
 */
export function getTzBounds(
	nowMs: number,
	timezone: string,
	offsets: { todayOffset?: number; weekOffset?: number; monthOffset?: number } = {}
): TimezoneBounds {
	const tz = normalizeTimeZone(timezone);
	const nowZoned = new TZDate(new Date(nowMs), tz);

	const targetDay = offsets.todayOffset ? addDays(nowZoned, offsets.todayOffset) : nowZoned;
	const targetWeek = offsets.weekOffset ? addWeeks(nowZoned, offsets.weekOffset) : nowZoned;
	const targetMonth = offsets.monthOffset ? addMonths(nowZoned, offsets.monthOffset) : nowZoned;

	return {
		timezone: tz,
		startOfTodayMs: startOfDay(targetDay).getTime(),
		endOfTodayMs: endOfDay(targetDay).getTime(),
		startOfWeekMs: startOfWeek(targetWeek, { weekStartsOn: 1 }).getTime(),
		endOfWeekMs: endOfWeek(targetWeek, { weekStartsOn: 1 }).getTime(),
		startOfMonthMs: startOfMonth(targetMonth).getTime(),
		endOfMonthMs: endOfMonth(targetMonth).getTime(),
		todayKey: formatLocalDateKey(targetDay, tz)
	};
}

function getEffectiveReferenceMs(task: TaskDto): number | null {
	const raw = task.deadlineAt ?? task.scheduledAt;
	if (!raw) return null;
	const ms = new Date(raw).getTime();
	return Number.isNaN(ms) ? null : ms;
}

function getDeadlineMs(task: TaskDto): number | null {
	if (!task.deadlineAt) return null;
	const ms = new Date(task.deadlineAt).getTime();
	return Number.isNaN(ms) ? null : ms;
}

function computeMetrics(items: readonly TaskDto[]): BucketMetrics {
	const total = items.length;
	let completed = 0;
	for (const item of items) {
		if (item.status === 'completed') completed += 1;
	}
	return {
		total,
		completed,
		active: total - completed
	};
}

/**
 * Single authoritative task bucketing predicate shared across Overview, sidebar badges,
 * and Today / This Week / This Month views.
 */
export function bucketTasks(
	tasks: readonly TaskDto[],
	nowMs: number,
	timezone: string
): TaskBuckets {
	const bounds = getTzBounds(nowMs, timezone);
	const today: TaskDto[] = [];
	const week: TaskDto[] = [];
	const month: TaskDto[] = [];
	const overdue: TaskDto[] = [];

	for (const task of tasks) {
		if (task.deletedAt !== null) continue;

		const refMs = getEffectiveReferenceMs(task);
		const deadlineMs = getDeadlineMs(task);
		const isDone = task.status === 'completed';

		if (!isDone && deadlineMs !== null && deadlineMs < nowMs) {
			overdue.push(task);
		}

		// Today: due/scheduled today, active overdue carryover, or unscheduled with today horizon
		const isDueToday =
			refMs !== null && refMs >= bounds.startOfTodayMs && refMs <= bounds.endOfTodayMs;
		const isActiveOverdueCarryover =
			!isDone && deadlineMs !== null && deadlineMs < bounds.startOfTodayMs;
		const isUnscheduledToday = refMs === null && task.horizon === 'today';

		if (isDueToday || isActiveOverdueCarryover || isUnscheduledToday) {
			today.push(task);
		}

		// This Week (Mon-Sun): due/scheduled inside week bounds, overdue carryover, or unscheduled week/today items
		const isDueThisWeek =
			refMs !== null && refMs >= bounds.startOfWeekMs && refMs <= bounds.endOfWeekMs;
		const isUnscheduledWeek = refMs === null && task.horizon === 'week';

		if (isDueThisWeek || isActiveOverdueCarryover || isUnscheduledWeek || isUnscheduledToday) {
			week.push(task);
		}

		// This Month: due/scheduled inside month bounds, or unscheduled with month horizon
		const isDueThisMonth =
			refMs !== null && refMs >= bounds.startOfMonthMs && refMs <= bounds.endOfMonthMs;
		const isUnscheduledMonth = refMs === null && task.horizon === 'month';

		if (isDueThisMonth || isUnscheduledMonth) {
			month.push(task);
		}
	}

	return {
		today,
		week,
		month,
		overdue,
		metrics: {
			today: computeMetrics(today),
			week: computeMetrics(week),
			month: computeMetrics(month)
		}
	};
}

function formatParts(absMs: number): string {
	const totalSeconds = Math.max(0, Math.floor(absMs / 1000));
	const days = Math.floor(totalSeconds / 86400);
	const hours = Math.floor((totalSeconds % 86400) / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;

	if (days > 0) return `${days}d ${hours}h ${minutes}m`;
	if (hours > 0) return `${hours}h ${minutes}m`;
	if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
	return `${seconds}s`;
}

/**
 * Formats live "time left to complete" countdown badge state for any task.
 */
export function formatCountdown(
	deadlineIso: string | null,
	nowMs: number,
	status: TaskStatus
): CountdownDisplay {
	if (status === 'completed') {
		return { label: 'Done', isOverdue: false, urgency: 'done', remainingMs: null };
	}
	if (!deadlineIso) {
		return { label: 'No deadline', isOverdue: false, urgency: 'none', remainingMs: null };
	}

	const deadlineMs = new Date(deadlineIso).getTime();
	if (Number.isNaN(deadlineMs)) {
		return { label: 'No deadline', isOverdue: false, urgency: 'none', remainingMs: null };
	}

	const diff = deadlineMs - nowMs;
	if (diff <= 0) {
		return {
			label: `Overdue ${formatParts(-diff)}`,
			isOverdue: true,
			urgency: 'overdue',
			remainingMs: diff
		};
	}

	const urgency = diff <= 60 * 60 * 1000 ? 'soon' : 'normal';
	return {
		label: `${formatParts(diff)} left`,
		isOverdue: false,
		urgency,
		remainingMs: diff
	};
}

/**
 * Computes skew-clamped total elapsed work seconds for active or paused stopwatch tasks.
 */
export function computeElapsedSeconds(
	task: Pick<TaskDto, 'status' | 'loggedSeconds' | 'activeRunStartedAt'>,
	nowMs: number
): number {
	const base = Math.max(0, task.loggedSeconds);
	if (task.status !== 'in_progress' || !task.activeRunStartedAt) {
		return base;
	}
	const startedMs = new Date(task.activeRunStartedAt).getTime();
	if (Number.isNaN(startedMs)) return base;
	return base + Math.max(0, Math.floor((nowMs - startedMs) / 1000));
}

export function formatStopwatch(totalSeconds: number): string {
	const clamped = Math.max(0, Math.floor(totalSeconds));
	const hrs = Math.floor(clamped / 3600);
	const mins = Math.floor((clamped % 3600) / 60);
	const secs = clamped % 60;
	const pad = (n: number) => String(n).padStart(2, '0');
	return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
