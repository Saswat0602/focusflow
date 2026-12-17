import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import {
	enforceUserRateLimit,
	parseJsonBody,
	validatePayload
} from '#lib/server/http/api-response.ts';
import { confirmNotificationEmailOtp } from '#lib/server/preferences/preferences-repository.ts';

const VerifyOtpSchema = z.object({
	code: z
		.string()
		.trim()
		.regex(/^\d{6}$/, 'Enter the 6-digit verification code')
});

export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'prefs:otp-confirm',
		locals.user.id,
		request,
		getClientAddress(),
		15,
		15 * 60 * 1000
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(VerifyOtpSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const result = await confirmNotificationEmailOtp(locals.user.id, parsed.data.code);
	if (!result.ok) {
		return json({ error: result.error }, { status: 400 });
	}

	return json({ preferences: result.prefs });
};
