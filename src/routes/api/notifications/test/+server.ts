import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { enforceUserRateLimit, resolveUserTimeZone } from '#lib/server/http/api-response.ts';
import { createTask } from '#lib/server/tasks/task-repository.ts';

export const POST: RequestHandler = async ({ locals, request, cookies, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	// Strictly limit test alert generation (protects Gmail SMTP daily quota)
	const limited = enforceUserRateLimit(
		'notif:test',
		locals.user.id,
		request,
		getClientAddress(),
		5,
		15 * 60 * 1000
	);
	if (limited) return limited;

	const timezone = await resolveUserTimeZone(locals.user.id, cookies);
	const triggerAt = new Date(Date.now() + 5000).toISOString();

	const task = await createTask(
		locals.user.id,
		{
			id: crypto.randomUUID(),
			title: 'Scheduled 5-second test reminder',
			description: 'Verifies live Web Push notification, Gmail SMTP delivery, and alert chime.',
			status: 'not_started',
			priority: 'high',
			horizon: 'today',
			scheduledAt: null,
			deadlineAt: triggerAt,
			estimatedMinutes: 5,
			repeat: 'none',
			channels: { webPush: true, email: true },
			reminders: [{ triggerAt, channels: { webPush: true, email: true } }],
			idempotencyKey: crypto.randomUUID()
		},
		timezone
	);

	return json({ task, triggerAt }, { status: 201 });
};
