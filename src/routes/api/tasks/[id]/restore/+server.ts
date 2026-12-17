import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { enforceUserRateLimit, validateUuid } from '#lib/server/http/api-response.ts';
import { restoreTask } from '#lib/server/tasks/task-repository.ts';

export const POST: RequestHandler = async ({ locals, params, request, getClientAddress }) => {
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

	const task = await restoreTask(locals.user.id, taskId);
	if (!task) {
		return json({ error: 'Task not found in trash' }, { status: 404 });
	}

	return json({ task });
};
