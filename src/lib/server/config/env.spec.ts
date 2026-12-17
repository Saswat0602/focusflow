import { describe, expect, it } from 'vitest';
import { parseServerEnv } from './env';

const VALID_RAW = {
	MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/',
	MONGODB_DB_NAME: 'FocusFlow',
	BETTER_AUTH_SECRET: 'a'.repeat(32),
	BETTER_AUTH_URL: 'https://focusflow.example.com',
	GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com',
	GOOGLE_CLIENT_SECRET: 'client-secret-value',
	EMAIL_USER: 'alerts@example.com',
	EMAIL_PASS: 'app-password',
	SMTP_HOST: 'smtp.gmail.com',
	SMTP_PORT: '587',
	CRON_SECRET: 'b'.repeat(32)
};

describe('parseServerEnv', () => {
	it('parses valid environment configuration and coerces SMTP_PORT', () => {
		const parsed = parseServerEnv(VALID_RAW);
		expect(parsed.MONGODB_DB_NAME).toBe('FocusFlow');
		expect(parsed.SMTP_PORT).toBe(587);
		expect(parsed.VAPID_PUBLIC_KEY).toBe('');
	});

	it('falls back to https://VERCEL_URL when BETTER_AUTH_URL is unset', () => {
		const parsed = parseServerEnv({
			...VALID_RAW,
			BETTER_AUTH_URL: undefined,
			VERCEL_URL: 'focusflow-preview.vercel.app'
		});
		expect(parsed.BETTER_AUTH_URL).toBe('https://focusflow-preview.vercel.app');
	});

	it('rejects short secrets without leaking secret values in the error message', () => {
		expect(() =>
			parseServerEnv({
				...VALID_RAW,
				BETTER_AUTH_SECRET: 'too-short-secret-value-xyz'
			})
		).toThrowError(/BETTER_AUTH_SECRET/);

		try {
			parseServerEnv({
				...VALID_RAW,
				BETTER_AUTH_SECRET: 'super-sensitive-short-val'
			});
		} catch (err) {
			const message = err instanceof Error ? err.message : '';
			expect(message).not.toContain('super-sensitive-short-val');
		}
	});
});
