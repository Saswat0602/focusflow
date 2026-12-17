import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { TaskDto } from '#lib/domain/task.ts';
import TaskRow from './TaskRow.svelte';

function makeTask(overrides: Partial<TaskDto> = {}): TaskDto {
	const now = '2026-12-17T10:00:00.000Z';
	return {
		id: '11111111-1111-4111-8111-111111111111',
		userId: 'user-1',
		title: 'Ship FocusFlow countdown badge',
		description: 'Verify timer and status actions',
		status: 'not_started',
		priority: 'high',
		horizon: 'today',
		scheduledAt: null,
		deadlineAt: '2026-12-17T10:45:00.000Z',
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

describe('TaskRow.svelte', () => {
	it('renders title, live countdown, and triggers status transitions', async () => {
		const onTransition = vi.fn();
		const onOpen = vi.fn();
		const nowMs = Date.parse('2026-12-17T10:00:00.000Z');

		await render(TaskRow, {
			task: makeTask(),
			timezone: 'UTC',
			nowMs,
			onTransition,
			onOpen
		});

		await expect.element(page.getByText('Ship FocusFlow countdown badge')).toBeVisible();
		await expect.element(page.getByText('Verify timer and status actions')).toBeVisible();
		await expect.element(page.getByText('45m 00s left')).toBeVisible();

		await page.getByRole('button', { name: 'Start task timer' }).click();
		expect(onTransition).toHaveBeenCalledWith(
			'11111111-1111-4111-8111-111111111111',
			'in_progress'
		);
	});

	it('displays days, hours, and minutes remaining even in compact lists', async () => {
		const nowMs = Date.parse('2026-12-17T10:00:00.000Z');
		await render(TaskRow, {
			task: makeTask({
				id: '22222222-2222-4222-8222-222222222222',
				deadlineAt: '2026-12-19T14:15:00.000Z'
			}),
			compact: true,
			timezone: 'UTC',
			nowMs,
			onTransition: vi.fn(),
			onOpen: vi.fn()
		});

		await expect.element(page.getByText('2d 4h 15m left')).toBeVisible();
		await expect.element(page.getByText('Verify timer and status actions')).toBeVisible();
	});
});
