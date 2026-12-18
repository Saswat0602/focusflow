import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { UpdateTaskSchema } from '#lib/domain/task.ts';
import {
	enforceUserRateLimit,
	parseJsonBody,
	resolveUserTimeZone,
	validatePayload,
	validateUuid
} from '#lib/server/http/api-response.ts';
import { scheduleReminderWakeups } from '#lib/server/notifications/scheduler.ts';
import { getTaskById, softDeleteTask, updateTask } from '#lib/server/tasks/task-repository.ts';

export const GET: RequestHandler = async ({ locals, params, request, getClientAddress }) => {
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

	const taskId = validateUuid(params.id);
	if (!taskId) {
		return json({ error: 'Invalid task ID' }, { status: 400 });
	}

	const task = await getTaskById(locals.user.id, taskId);
	if (!task) {
		return json({ error: 'Task not found' }, { status: 404 });
	}

	return json({ task });
};

export const PATCH: RequestHandler = async ({
	locals,
	params,
	request,
	cookies,
	getClientAddress
}) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'tasks:write',
		locals.user.id,
		request,
		getClientAddress(),
		90
	);
	if (limited) return limited;

	const taskId = validateUuid(params.id);
	if (!taskId) {
		return json({ error: 'Invalid task ID' }, { status: 400 });
	}

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(UpdateTaskSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const timezone = await resolveUserTimeZone(locals.user.id, cookies);
	const result = await updateTask(locals.user.id, taskId, parsed.data, timezone);

	if (result.kind === 'not_found') {
		return json({ error: 'Task not found' }, { status: 404 });
	}
	if (result.kind === 'conflict') {
		return json({ error: 'Version conflict', latest: result.latest }, { status: 409 });
	}

	const toSchedule = [
		...result.task.reminders,
		...(result.spawnedNextTask ? result.spawnedNextTask.reminders : [])
	];
	await scheduleReminderWakeups(toSchedule);

	return json({ task: result.task, spawnedNextTask: result.spawnedNextTask });
};

export const DELETE: RequestHandler = async ({
	locals,
	params,
	url,
	request,
	getClientAddress
}) => {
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

	const taskId = validateUuid(params.id);
	if (!taskId) {
		return json({ error: 'Invalid task ID' }, { status: 400 });
	}

	const mutationId = url.searchParams.get('mutationId')?.trim() || undefined;
	const task = await softDeleteTask(locals.user.id, taskId, mutationId);
	if (!task) {
		return json({ error: 'Task not found' }, { status: 404 });
	}

	return json({ task });
};
