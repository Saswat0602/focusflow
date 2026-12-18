import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import {
	enforceUserRateLimit,
	parseJsonBody,
	validatePayload
} from '#lib/server/http/api-response.ts';
import {
	dispatchDueReminders,
	logDocToDto,
	type NotificationLogDocument
} from '#lib/server/notifications/dispatcher.ts';
import { getBackgroundSchedulerStatus } from '#lib/server/notifications/scheduler.ts';

const NotificationActionSchema = z.object({
	action: z.enum(['mark-read', 'clear', 'tick'])
});

export const GET: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'notif:read',
		locals.user.id,
		request,
		getClientAddress(),
		120
	);
	if (limited) return limited;

	const db = await getDb();
	const col = db.collection<NotificationLogDocument>('notification_logs');

	const [docs, unreadCount, scheduler] = await Promise.all([
		col.find({ userId: locals.user.id }).sort({ createdAt: -1 }).limit(30).toArray(),
		col.countDocuments({ userId: locals.user.id, readAt: null }),
		getBackgroundSchedulerStatus(db)
	]);

	return json({
		logs: docs.map(logDocToDto),
		unreadCount,
		scheduler
	});
};

export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'notif:write',
		locals.user.id,
		request,
		getClientAddress(),
		60
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(NotificationActionSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const db = await getDb();
	const col = db.collection<NotificationLogDocument>('notification_logs');

	if (parsed.data.action === 'mark-read') {
		await col.updateMany(
			{ userId: locals.user.id, readAt: null },
			{ $set: { readAt: new Date() } }
		);
		return json({ ok: true });
	}

	if (parsed.data.action === 'clear') {
		await col.deleteMany({ userId: locals.user.id });
		return json({ ok: true });
	}

	const summary = await dispatchDueReminders({
		userIdFilter: locals.user.id,
		batchLimit: 10
	});
	return json({ ok: true, summary });
};
