import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import {
	enforceUserRateLimit,
	parseJsonBody,
	validatePayload
} from '#lib/server/http/api-response.ts';
import {
	listUserPushSubscriptions,
	removeUserPushSubscription,
	upsertPushSubscription,
	validatePushEndpointUrl
} from '#lib/server/notifications/subscription-repository.ts';
import { getPublicVapidKey } from '#lib/server/notifications/web-push.ts';

const SubscribeSchema = z.object({
	endpoint: z.url().max(2048),
	keys: z.object({
		p256dh: z.string().min(10).max(512),
		auth: z.string().min(8).max(512)
	}),
	deviceLabel: z.string().trim().max(120).optional()
});

const DeleteSchema = z.object({
	endpoint: z.url().max(2048).optional(),
	id: z.uuid().optional()
});

function deriveDeviceLabel(userAgent: string | null): string {
	if (!userAgent) return 'Browser Device';
	if (/iPhone|iPad/i.test(userAgent)) return 'iOS Safari / PWA';
	if (/Android/i.test(userAgent)) return 'Android Browser / PWA';
	if (/Edg\//i.test(userAgent)) return 'Microsoft Edge';
	if (/Firefox\//i.test(userAgent)) return 'Firefox';
	if (/Chrome\//i.test(userAgent)) return 'Chrome Desktop';
	if (/Safari\//i.test(userAgent)) return 'Safari';
	return 'Web Browser';
}

export const GET: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'push:read',
		locals.user.id,
		request,
		getClientAddress(),
		60
	);
	if (limited) return limited;

	const subs = await listUserPushSubscriptions(locals.user.id);
	return json({
		publicKey: getPublicVapidKey(),
		devices: subs.map((s) => ({
			id: s._id,
			deviceLabel: s.deviceLabel,
			lastSuccessAt: s.lastSuccessAt ? s.lastSuccessAt.toISOString() : null,
			updatedAt: s.updatedAt.toISOString()
		}))
	});
};

export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'push:write',
		locals.user.id,
		request,
		getClientAddress(),
		30
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(SubscribeSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const ssrfCheck = await validatePushEndpointUrl(parsed.data.endpoint);
	if (!ssrfCheck.ok) {
		return json({ error: ssrfCheck.reason }, { status: 422 });
	}

	const deviceLabel =
		parsed.data.deviceLabel || deriveDeviceLabel(request.headers.get('user-agent'));

	const saved = await upsertPushSubscription(locals.user.id, {
		endpoint: ssrfCheck.url.toString(),
		keys: parsed.data.keys,
		deviceLabel
	});

	return json(
		{
			device: {
				id: saved._id,
				deviceLabel: saved.deviceLabel,
				updatedAt: saved.updatedAt.toISOString()
			}
		},
		{ status: 201 }
	);
};

export const DELETE: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'push:write',
		locals.user.id,
		request,
		getClientAddress(),
		30
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(DeleteSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const removed = await removeUserPushSubscription(locals.user.id, parsed.data);
	return json({ removed });
};
