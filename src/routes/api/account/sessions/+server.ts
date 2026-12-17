import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { getAuth } from '#lib/server/auth/auth.ts';
import { sanitizeSessionList } from '#lib/server/auth/session-presenter.ts';
import { getDb } from '#lib/server/db/client.ts';
import { checkRateLimit, extractClientIp } from '#lib/server/http/rate-limit.ts';

const SessionActionSchema = z.discriminatedUnion('action', [
	z.object({ action: z.literal('refresh-google') }),
	z.object({ action: z.literal('revoke-others') }),
	z.object({
		action: z.literal('revoke-one'),
		sessionId: z.string().trim().min(1)
	})
]);

export const GET: RequestHandler = async ({ locals, request }) => {
	if (!locals.user || !locals.session) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const [auth, db] = await Promise.all([getAuth(), getDb()]);
	const [sessions, rawAccount] = await Promise.all([
		auth.api.listSessions({ headers: request.headers }),
		db
			.collection<{
				refreshToken?: string | null;
				accessTokenExpiresAt?: Date | string | null;
				scope?: string | null;
			}>('account')
			.findOne(
				{ userId: locals.user.id, providerId: 'google' },
				{ projection: { refreshToken: 1, accessTokenExpiresAt: 1, scope: 1 } }
			)
	]);

	const hasRefreshToken = Boolean(rawAccount?.refreshToken);
	let accessTokenExpiresAt: string | null = null;
	if (
		rawAccount?.accessTokenExpiresAt instanceof Date ||
		typeof rawAccount?.accessTokenExpiresAt === 'string'
	) {
		accessTokenExpiresAt = new Date(rawAccount.accessTokenExpiresAt).toISOString();
	}
	const scopes =
		typeof rawAccount?.scope === 'string' && rawAccount.scope.trim().length > 0
			? rawAccount.scope.split(/[\s,]+/).filter(Boolean)
			: [];

	return json({
		sessions: sanitizeSessionList(sessions, locals.session.id),
		googleAccount: rawAccount
			? {
					connected: true,
					hasRefreshToken,
					scopes,
					accessTokenExpiresAt
				}
			: { connected: false, hasRefreshToken: false, scopes: [], accessTokenExpiresAt: null }
	});
};

export const POST: RequestHandler = async ({ locals, request, getClientAddress }) => {
	if (!locals.user || !locals.session) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const rl = checkRateLimit(
		`sessions:${locals.user.id}:${extractClientIp(request, getClientAddress())}`,
		20,
		60_000
	);
	if (!rl.allowed) {
		return json(
			{ error: 'Too many requests. Please wait before trying again.' },
			{ status: 429, headers: { 'Retry-After': String(rl.retryAfterSeconds) } }
		);
	}

	let rawBody: unknown;
	try {
		rawBody = await request.json();
	} catch {
		return json({ error: 'Invalid JSON request body' }, { status: 400 });
	}

	const parsed = SessionActionSchema.safeParse(rawBody);
	if (!parsed.success) {
		return json(
			{ error: 'Validation failed', details: z.flattenError(parsed.error) },
			{ status: 422 }
		);
	}

	const auth = await getAuth();
	const data = parsed.data;

	if (data.action === 'revoke-others') {
		await auth.api.revokeOtherSessions({ headers: request.headers });
		return json({ ok: true });
	}

	if (data.action === 'revoke-one') {
		if (data.sessionId === locals.session.id) {
			return json({ error: 'Use sign-out to terminate the current session' }, { status: 400 });
		}
		const sessions = await auth.api.listSessions({ headers: request.headers });
		const target = sessions.find((s) => s.id === data.sessionId);
		if (!target) {
			return json({ error: 'Session not found' }, { status: 404 });
		}
		await auth.api.revokeSession({
			body: { token: target.token },
			headers: request.headers
		});
		return json({ ok: true });
	}

	const accounts = await auth.api.listUserAccounts({ headers: request.headers });
	const googleAccount = accounts.find((a) => a.providerId === 'google');
	if (!googleAccount) {
		return json({ error: 'Google account not linked' }, { status: 404 });
	}

	const refreshed = await auth.api.refreshToken({
		body: { accountId: googleAccount.id },
		headers: request.headers
	});

	return json({
		ok: true,
		accessTokenExpiresAt: refreshed.accessTokenExpiresAt
			? new Date(refreshed.accessTokenExpiresAt).toISOString()
			: null
	});
};
