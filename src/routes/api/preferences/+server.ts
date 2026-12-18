import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { normalizeTimeZone } from '#lib/domain/task.ts';
import {
	enforceUserRateLimit,
	invalidateUserTimeZoneCache,
	parseJsonBody,
	validatePayload
} from '#lib/server/http/api-response.ts';
import { sendVerificationOtpEmail } from '#lib/server/notifications/email-sender.ts';
import {
	getOrCreatePreferences,
	updatePreferences,
	UpdatePreferencesSchema
} from '#lib/server/preferences/preferences-repository.ts';

export const GET: RequestHandler = async ({ locals, cookies, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'prefs:read',
		locals.user.id,
		request,
		getClientAddress(),
		60
	);
	if (limited) return limited;

	const cookieTz = normalizeTimeZone(cookies.get('ff_tz'), 'UTC');
	const preferences = await getOrCreatePreferences(locals.user.id, locals.user.email, cookieTz);
	return json({ preferences });
};

export const PATCH: RequestHandler = async ({ locals, cookies, request, getClientAddress }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const limited = enforceUserRateLimit(
		'prefs:write',
		locals.user.id,
		request,
		getClientAddress(),
		30
	);
	if (limited) return limited;

	const body = await parseJsonBody(request);
	if (!body.ok) return body.response;

	const parsed = validatePayload(UpdatePreferencesSchema, body.data);
	if (!parsed.ok) return parsed.response;

	const cookieTz = normalizeTimeZone(cookies.get('ff_tz'), 'UTC');
	const { prefs, pendingOtpToSend } = await updatePreferences(
		locals.user.id,
		locals.user.email,
		parsed.data,
		cookieTz
	);
	invalidateUserTimeZoneCache(locals.user.id);

	let otpWarning: string | null = null;
	if (pendingOtpToSend) {
		const otpLimited = enforceUserRateLimit(
			'prefs:otp-send',
			locals.user.id,
			request,
			getClientAddress(),
			3,
			60 * 60 * 1000
		);
		if (otpLimited) return otpLimited;

		const mailResult = await sendVerificationOtpEmail(
			pendingOtpToSend.email,
			pendingOtpToSend.code
		);
		if (!mailResult.ok) {
			otpWarning = 'Could not send verification email right now. Please try again later.';
		}
	}

	return json({
		preferences: prefs,
		verificationSent: Boolean(pendingOtpToSend && !otpWarning),
		warning: otpWarning
	});
};
