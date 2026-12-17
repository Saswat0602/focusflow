import { describe, expect, it } from 'vitest';
import {
	advanceAnchoredDate,
	applyTaskStatusTransition,
	buildRecurrenceAnchor,
	resolveReminderSpecs,
	type TaskDto
} from './task.ts';
import { getFirstName, getTimeOfDayGreeting } from './local-datetime.ts';
import {
	bucketTasks,
	clampClientTimestamp,
	computeElapsedSeconds,
	formatCountdown,
	formatStopwatch
} from './time-buckets.ts';

function makeTask(overrides: Partial<TaskDto> = {}): TaskDto {
	const now = '2026-12-17T06:00:00.000Z';
	return {
		id: '11111111-1111-4111-8111-111111111111',
		userId: 'user-1',
		title: 'Sample task',
		description: '',
		status: 'not_started',
		priority: 'medium',
		horizon: 'today',
		scheduledAt: null,
		deadlineAt: null,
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
		version: 1,
		deletedAt: null,
		createdAt: now,
		updatedAt: now,
		...overrides
	};
}

describe('task status & timer state machine', () => {
	it('tracks elapsed seconds across start -> pause -> resume -> complete', () => {
		const t0 = Date.parse('2026-12-17T08:00:00.000Z');
		const started = applyTaskStatusTransition(
			{
				status: 'not_started',
				startedAt: null,
				activeRunStartedAt: null,
				loggedSeconds: 0,
				completedAt: null
			},
			'in_progress',
			t0
		);
		expect(started.status).toBe('in_progress');
		expect(started.activeRunStartedAt).toBe('2026-12-17T08:00:00.000Z');

		const paused = applyTaskStatusTransition(started, 'paused', t0 + 95_000);
		expect(paused.status).toBe('paused');
		expect(paused.loggedSeconds).toBe(95);
		expect(paused.activeRunStartedAt).toBeNull();

		const resumed = applyTaskStatusTransition(paused, 'in_progress', t0 + 120_000);
		const completed = applyTaskStatusTransition(resumed, 'completed', t0 + 185_000);
		expect(completed.status).toBe('completed');
		expect(completed.loggedSeconds).toBe(160);
		expect(completed.completedAt).toBe('2026-12-17T08:03:05.000Z');
	});

	it('clamps active stopwatch against negative clock skew', () => {
		const futureStart = '2026-12-17T10:05:00.000Z';
		const now = Date.parse('2026-12-17T10:00:00.000Z');
		expect(
			computeElapsedSeconds(
				{ status: 'in_progress', loggedSeconds: 42, activeRunStartedAt: futureStart },
				now
			)
		).toBe(42);
		expect(formatStopwatch(3665)).toBe('1:01:05');
	});
});

describe('anchored recurrence & DST / month-end preservation', () => {
	it('preserves local wall-clock time across US spring-forward DST', () => {
		const tz = 'America/New_York';
		const baseIso = '2026-03-08T01:30:00.000-05:00';
		const anchor = buildRecurrenceAnchor(baseIso, tz);
		const next = advanceAnchoredDate(baseIso, 'daily', anchor, tz);
		expect(next.toISOString()).toBe(new Date('2026-03-09T01:30:00.000-04:00').toISOString());
	});

	it('clamps month-end dates without permanently drifting off the 31st', () => {
		const tz = 'UTC';
		const jan31 = '2026-01-31T09:00:00.000Z';
		const anchor = buildRecurrenceAnchor(jan31, tz);
		const feb = advanceAnchoredDate(jan31, 'monthly', anchor, tz);
		expect(feb.toISOString()).toBe('2026-02-28T09:00:00.000Z');
		const mar = advanceAnchoredDate(feb.toISOString(), 'monthly', anchor, tz);
		expect(mar.toISOString()).toBe('2026-03-31T09:00:00.000Z');
	});
});

describe('timezone buckets & countdowns', () => {
	it('matches Overview metrics with Today, Week, and Month lists in Asia/Kolkata', () => {
		const tz = 'Asia/Kolkata'; // UTC+05:30
		// 2026-12-17 18:30 IST = 2026-12-17T13:00:00Z
		const nowMs = Date.parse('2026-12-17T13:00:00.000Z');

		const tasks: TaskDto[] = [
			makeTask({
				id: '11111111-1111-4111-8111-111111111111',
				deadlineAt: '2026-12-17T18:00:00.000Z', // 23:30 IST on Dec 17 -> Today + Week + Month
				status: 'in_progress'
			}),
			makeTask({
				id: '22222222-2222-4222-8222-222222222222',
				deadlineAt: '2026-12-17T08:00:00.000Z', // 13:30 IST on Dec 17 -> Completed Today
				status: 'completed'
			}),
			makeTask({
				id: '33333333-3333-4333-8333-333333333333',
				deadlineAt: '2026-12-16T08:00:00.000Z', // Yesterday overdue active -> Today carryover + Overdue
				status: 'not_started'
			}),
			makeTask({
				id: '44444444-4444-4444-8444-444444444444',
				horizon: 'week',
				deadlineAt: null
			}),
			makeTask({
				id: '55555555-5555-4555-8555-555555555555',
				deletedAt: '2026-12-17T00:00:00.000Z'
			})
		];

		const buckets = bucketTasks(tasks, nowMs, tz);
		expect(buckets.today).toHaveLength(3);
		expect(buckets.metrics.today).toEqual({ total: 3, completed: 1, active: 2 });
		expect(buckets.overdue).toHaveLength(1);
		expect(buckets.week.map((t) => t.id)).toContain('44444444-4444-4444-8444-444444444444');
		expect(buckets.metrics.week.total).toBe(buckets.week.length);
		expect(buckets.metrics.month.total).toBe(buckets.month.length);
	});

	it('formats live countdown states and clamps offline client timestamps', () => {
		const nowMs = Date.parse('2026-12-17T10:00:00.000Z');
		expect(formatCountdown('2026-12-17T10:30:15.000Z', nowMs, 'in_progress')).toEqual({
			label: '30m 15s left',
			isOverdue: false,
			urgency: 'soon',
			remainingMs: 1_815_000
		});
		expect(formatCountdown('2026-12-19T14:15:00.000Z', nowMs, 'not_started')).toEqual({
			label: '2d 4h 15m left',
			isOverdue: false,
			urgency: 'normal',
			remainingMs: (2 * 86400 + 4 * 3600 + 15 * 60) * 1000
		});
		expect(formatCountdown('2026-12-17T09:50:00.000Z', nowMs, 'not_started').isOverdue).toBe(true);
		expect(formatCountdown('2026-12-17T09:50:00.000Z', nowMs, 'completed').urgency).toBe('done');

		expect(getFirstName('Saswat Ranjan')).toBe('Saswat');
		expect(getFirstName('')).toBe('there');
		expect(getTimeOfDayGreeting(Date.parse('2026-12-17T04:00:00.000Z'), 'Asia/Kolkata')).toBe(
			'Good morning'
		);
		expect(getTimeOfDayGreeting(Date.parse('2026-12-17T08:00:00.000Z'), 'Asia/Kolkata')).toBe(
			'Good afternoon'
		);
		expect(getTimeOfDayGreeting(Date.parse('2026-12-17T14:00:00.000Z'), 'Asia/Kolkata')).toBe(
			'Good evening'
		);

		// Skew clamp: 1 hour into future gets clamped to +60s
		const farFuture = new Date(nowMs + 3_600_000).toISOString();
		expect(clampClientTimestamp(farFuture, nowMs)).toBe(nowMs + 60_000);
	});

	it('resolves and deduplicates offset and explicit reminders', () => {
		const deadline = new Date('2026-12-17T15:00:00.000Z');
		const specs = resolveReminderSpecs(
			[{ offsetMinutes: 15 }, { triggerAt: '2026-12-17T14:45:00.000Z' }, { offsetMinutes: 60 }],
			deadline,
			{ webPush: true, email: false },
			() => 'rem-uuid'
		);
		expect(specs).toHaveLength(2);
		expect(specs[0]?.triggerAt.toISOString()).toBe('2026-12-17T14:00:00.000Z');
		expect(specs[1]?.triggerAt.toISOString()).toBe('2026-12-17T14:45:00.000Z');
	});
});
