import { betterAuth } from 'better-auth';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';
import { dev } from '$app/env';
import { getServerEnv } from '#lib/server/config/env.ts';
import { getDb, getMongoClient } from '#lib/server/db/client.ts';
import { ensureIndexes } from '#lib/server/db/indexes.ts';

async function createAuthInstance() {
	const env = getServerEnv();
	const [client, db] = await Promise.all([getMongoClient(), getDb()]);
	await ensureIndexes(db);

	const trustedOrigins = Array.from(
		new Set([
			env.BETTER_AUTH_URL,
			...(env.VERCEL_ORIGIN ? [env.VERCEL_ORIGIN] : []),
			...(dev ? ['http://localhost:5173', 'http://localhost:4173'] : [])
		])
	);

	return betterAuth({
		appName: 'FocusFlow',
		secret: env.BETTER_AUTH_SECRET,
		baseURL: env.BETTER_AUTH_URL,
		trustedOrigins,
		database: mongodbAdapter(db, { client }),
		account: {
			encryptOAuthTokens: true
		},
		session: {
			expiresIn: 60 * 60 * 24 * 30,
			updateAge: 60 * 60 * 24,
			cookieCache: {
				enabled: true,
				maxAge: 120,
				strategy: 'compact'
			}
		},
		rateLimit: {
			enabled: true,
			storage: 'database',
			window: 60,
			max: 30
		},
		socialProviders: {
			google: {
				clientId: env.GOOGLE_CLIENT_ID,
				clientSecret: env.GOOGLE_CLIENT_SECRET,
				...(env.GOOGLE_REDIRECT_URI ? { redirectURI: env.GOOGLE_REDIRECT_URI } : {}),
				accessType: 'offline',
				prompt: 'select_account consent'
			}
		},
		// sveltekitCookies must remain the last plugin in the list
		plugins: [sveltekitCookies(getRequestEvent)]
	});
}

export type FocusFlowAuth = Awaited<ReturnType<typeof createAuthInstance>>;

declare global {
	var __focusflowAuthPromise: Promise<FocusFlowAuth> | undefined;
}

/**
 * Lazily initializes and returns the singleton Better Auth instance.
 * Safe against SvelteKit build-time static analysis.
 */
export function getAuth(): Promise<FocusFlowAuth> {
	if (!globalThis.__focusflowAuthPromise) {
		globalThis.__focusflowAuthPromise = createAuthInstance().catch((err: unknown) => {
			globalThis.__focusflowAuthPromise = undefined;
			throw err;
		});
	}
	return globalThis.__focusflowAuthPromise;
}
