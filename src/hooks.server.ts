import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { building, dev } from '$app/env';
import { getAuth } from '#lib/server/auth/auth.ts';
import { ensureIndexes } from '#lib/server/db/indexes.ts';
import { withSecurityHeaders } from '#lib/server/http/security-headers.ts';
import { dispatchDueReminders } from '#lib/server/notifications/dispatcher.ts';

declare global {
	var __focusflowDevTicker: ReturnType<typeof setInterval> | undefined;
}

export const init: ServerInit = async () => {
	if (building) return;
	try {
		await ensureIndexes();
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Unknown DB startup error';
		console.warn(`[FocusFlow] Deferred index initialization (${message})`);
	}

	if (dev && !globalThis.__focusflowDevTicker) {
		globalThis.__focusflowDevTicker = setInterval(() => {
			void dispatchDueReminders().catch(() => undefined);
		}, 5000);
	}
};

export const handle: Handle = async ({ event, resolve }) => {
	if (building) {
		return resolve(event);
	}

	event.locals.user = null;
	event.locals.session = null;

	const pathname = event.url.pathname;
	if (pathname === '/offline') {
		const res = await resolve(event);
		return withSecurityHeaders(res);
	}

	const isApiRoute = pathname.startsWith('/api/');
	const isAuthRoute = pathname === '/api/auth' || pathname.startsWith('/api/auth/');
	const isCronRoute = pathname === '/api/cron' || pathname.startsWith('/api/cron/');
	const isUnsubscribeRoute = pathname === '/api/notifications/unsubscribe';

	if (isCronRoute || isUnsubscribeRoute) {
		const res = await resolve(event);
		return withSecurityHeaders(res, { noStore: true });
	}

	const cookieHeader = event.request.headers.get('cookie') ?? '';
	const hasSessionCookie = cookieHeader.includes('better-auth');

	if (!isAuthRoute && !hasSessionCookie) {
		if (isApiRoute) {
			const unauthorized = new Response(JSON.stringify({ error: 'Unauthorized' }), {
				status: 401,
				headers: { 'Content-Type': 'application/json' }
			});
			return withSecurityHeaders(unauthorized, { noStore: true });
		}
		const response = await resolve(event);
		return withSecurityHeaders(response);
	}

	const auth = await getAuth();

	// Support Google OAuth clients registered with /api/auth/google/callback alongside Better Auth's /api/auth/callback/google
	if (pathname === '/api/auth/google/callback') {
		const targetUrl = new URL(event.url);
		targetUrl.pathname = '/api/auth/callback/google';
		const forwardedRequest = new Request(targetUrl, {
			method: event.request.method,
			headers: event.request.headers,
			...(event.request.method !== 'GET' && event.request.method !== 'HEAD'
				? { body: await event.request.arrayBuffer() }
				: {})
		});
		const authResponse = await auth.handler(forwardedRequest);
		return withSecurityHeaders(authResponse, { noStore: true });
	}

	const sessionResult = await auth.api.getSession({
		headers: event.request.headers
	});

	if (sessionResult) {
		event.locals.user = sessionResult.user;
		event.locals.session = sessionResult.session;
	}

	if (isApiRoute && !isAuthRoute && !isCronRoute && !isUnsubscribeRoute && !event.locals.user) {
		const unauthorized = new Response(JSON.stringify({ error: 'Unauthorized' }), {
			status: 401,
			headers: { 'Content-Type': 'application/json' }
		});
		return withSecurityHeaders(unauthorized, { noStore: true });
	}

	const response = await svelteKitHandler({ event, resolve, auth, building });
	const isPrivate = isApiRoute || Boolean(event.locals.user);

	return withSecurityHeaders(response, { noStore: isPrivate });
};
