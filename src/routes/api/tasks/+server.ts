import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { CreateTaskSchema, TASK_PRIORITIES, TASK_STATUSES } from '#lib/domain/task.ts';
import {
	enforceUserRateLimit,
	parseJsonBody,
	resolveUserTimeZone,
	validatePayload
} from '#lib/server/http/api-response.ts';
import { scheduleReminderWakeups } from '#lib/server/notifications/scheduler.ts';
import { createTask, listTasks } from '#lib/server/tasks/task-repository.ts';

const ListQuerySchema = z.object({
	search: z.string().trim().max(120).optional(),
	status: z.enum(TASK_STATUSES).optional(),
	priority: z.enum(TASK_PRIORITIES).optional(),
	limit: z.coerce.number().int().min(1).max(500).optional(),
	offset: z.coerce.number().int().min(0).optional()
});

export const GET: RequestHandler = async ({ locals, url, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'tasks:read',
		locals.user.id,
		request,
		getClientAddress(),
		120
	);
	if (limited) return limited;

	const query = validatePayload(ListQuerySchema, {
		search: url.searchParams.get('search') ?? undefined,
		status: url.searchParams.get('status') ?? undefined,
		priority: url.searchParams.get('priority') ?? undefined,
		limit: url.searchParams.get('limit') ?? undefined,
		offset: url.searchParams.get('offset') ?? undefined
	});
	if (!query.ok) return query.response;

	const result = await listTasks(locals.user.id, query.data);
	return json(result);
};

export const POST: RequestHandler = async ({ locals, request, cookies, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'tasks:write',
		locals.user.id,
		request,
		getClientAddress(),
		60
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(CreateTaskSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const timezone = await resolveUserTimeZone(locals.user.id, cookies);
	const task = await createTask(locals.user.id, parsed.data, timezone);
	await scheduleReminderWakeups(task.reminders);

	return json({ task }, { status: 201 });
};
