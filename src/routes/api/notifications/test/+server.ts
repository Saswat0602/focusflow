import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { enforceUserRateLimit } from '#lib/server/http/api-response.ts';
import { dispatchTestAlert } from '#lib/server/notifications/dispatcher.ts';

export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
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

	const log = await dispatchTestAlert(locals.user.id);
	return json({ ok: true, log }, { status: 200 });
};
