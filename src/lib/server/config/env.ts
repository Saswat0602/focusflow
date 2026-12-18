import { z } from 'zod';
import * as privateEnv from '$app/env/private';

const ServerEnvSchema = z.object({
	MONGODB_URI: z
		.string()
		.trim()
		.min(1, 'MONGODB_URI is required')
		.refine(
			(val) => val.startsWith('mongodb://') || val.startsWith('mongodb+srv://'),
			'MONGODB_URI must use mongodb:// or mongodb+srv://'
		),
	MONGODB_DB_NAME: z.string().trim().min(1, 'MONGODB_DB_NAME is required').default('FocusFlow'),
	BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
	BETTER_AUTH_URL: z.url('BETTER_AUTH_URL must be a valid URL'),
	GOOGLE_CLIENT_ID: z.string().trim().min(1, 'GOOGLE_CLIENT_ID is required'),
	GOOGLE_CLIENT_SECRET: z.string().trim().min(1, 'GOOGLE_CLIENT_SECRET is required'),
	GOOGLE_REDIRECT_URI: z
		.union([z.url(), z.literal('')])
		.optional()
		.default(''),
	EMAIL_USER: z.email('EMAIL_USER must be a valid email'),
	EMAIL_PASS: z.string().min(1, 'EMAIL_PASS is required'),
	SMTP_HOST: z.string().trim().min(1, 'SMTP_HOST is required').default('smtp.gmail.com'),
	SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
	CRON_SECRET: z.string().min(32, 'CRON_SECRET must be at least 32 characters'),
	VAPID_PUBLIC_KEY: z.string().trim().optional().default(''),
	VAPID_PRIVATE_KEY: z.string().trim().optional().default(''),
	VAPID_SUBJECT: z.string().trim().optional().default(''),
	QSTASH_TOKEN: z.string().trim().optional().default(''),
	QSTASH_URL: z.string().trim().optional().default('https://qstash.upstash.io'),
	VERCEL_ORIGIN: z.string().optional().default('')
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cachedEnv: ServerEnv | null = null;

function stripTrailingSlashes(url: string): string {
	return url.replace(/\/+$/, '');
}

/**
 * Parses and validates raw environment variables without logging secret values.
 */
export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
	const fallbackVercelOrigin = raw.VERCEL_PROJECT_PRODUCTION_URL
		? `https://${stripTrailingSlashes(raw.VERCEL_PROJECT_PRODUCTION_URL)}`
		: raw.VERCEL_URL
			? `https://${stripTrailingSlashes(raw.VERCEL_URL)}`
			: '';
	const rawAuthUrl = raw.BETTER_AUTH_URL?.trim();

	const result = ServerEnvSchema.safeParse({
		MONGODB_URI: raw.MONGODB_URI,
		MONGODB_DB_NAME: raw.MONGODB_DB_NAME || 'FocusFlow',
		BETTER_AUTH_SECRET: raw.BETTER_AUTH_SECRET,
		BETTER_AUTH_URL: rawAuthUrl
			? stripTrailingSlashes(rawAuthUrl)
			: fallbackVercelOrigin || undefined,
		VERCEL_ORIGIN: raw.VERCEL_URL ? `https://${stripTrailingSlashes(raw.VERCEL_URL)}` : '',
		GOOGLE_CLIENT_ID: raw.GOOGLE_CLIENT_ID,
		GOOGLE_CLIENT_SECRET: raw.GOOGLE_CLIENT_SECRET,
		GOOGLE_REDIRECT_URI: raw.GOOGLE_REDIRECT_URI ?? '',
		EMAIL_USER: raw.EMAIL_USER,
		EMAIL_PASS: raw.EMAIL_PASS,
		SMTP_HOST: raw.SMTP_HOST || 'smtp.gmail.com',
		SMTP_PORT: raw.SMTP_PORT || '587',
		CRON_SECRET: raw.CRON_SECRET,
		VAPID_PUBLIC_KEY: raw.VAPID_PUBLIC_KEY ?? '',
		VAPID_PRIVATE_KEY: raw.VAPID_PRIVATE_KEY ?? '',
		VAPID_SUBJECT: raw.VAPID_SUBJECT ?? '',
		QSTASH_TOKEN: raw.QSTASH_TOKEN ?? '',
		QSTASH_URL: raw.QSTASH_URL || 'https://qstash.upstash.io'
	});

	if (!result.success) {
		const flattened = z.flattenError(result.error);
		const fields = Object.entries(flattened.fieldErrors)
			.map(([field, messages]) => `${field}: ${(messages ?? []).join(', ')}`)
			.join('; ');
		throw new Error(`Invalid server environment configuration: ${fields}`);
	}

	return result.data;
}

/**
 * Lazily returns validated runtime server environment variables.
 * Safe against SvelteKit build-time module analysis when called inside request/init handlers.
 */
export function getServerEnv(): ServerEnv {
	if (!cachedEnv) {
		cachedEnv = parseServerEnv(privateEnv);
	}
	return cachedEnv;
}
