import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getServerEnv } from '#lib/server/config/env.ts';
import { verifyCronBearerToken } from '#lib/server/notifications/cron-auth.ts';
import { dispatchDueReminders } from '#lib/server/notifications/dispatcher.ts';
import { recordCronHeartbeat } from '#lib/server/notifications/scheduler.ts';

async function handleCron(request: Request): Promise<Response> {
	const env = getServerEnv();
	const authHeader =
		request.headers.get('authorization') ??
		(request.headers.get('x-cron-secret')
			? `Bearer ${request.headers.get('x-cron-secret')}`
			: null);

	if (!verifyCronBearerToken(authHeader, env.CRON_SECRET)) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const summary = await dispatchDueReminders();
	await recordCronHeartbeat({ claimed: summary.claimed, sent: summary.sent });
	return json({ ok: true, summary });
}

export const GET: RequestHandler = async ({ request }) => handleCron(request);
export const POST: RequestHandler = async ({ request }) => handleCron(request);
