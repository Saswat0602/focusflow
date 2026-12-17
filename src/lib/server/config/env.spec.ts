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
		expect(parsed.GOOGLE_REDIRECT_URI).toBe('');

		const withOverride = parseServerEnv({
			...VALID_RAW,
			GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback'
		});
		expect(withOverride.GOOGLE_REDIRECT_URI).toBe('http://localhost:5173/api/auth/google/callback');
	});

	it('falls back to Vercel production/preview URL and trims trailing slashes', () => {
		const withProd = parseServerEnv({
			...VALID_RAW,
			BETTER_AUTH_URL: undefined,
			VERCEL_PROJECT_PRODUCTION_URL: 'focusflow.vercel.app/',
			VERCEL_URL: 'focusflow-preview.vercel.app'
		});
		expect(withProd.BETTER_AUTH_URL).toBe('https://focusflow.vercel.app');
		expect(withProd.VERCEL_ORIGIN).toBe('https://focusflow-preview.vercel.app');

		const withPreviewOnly = parseServerEnv({
			...VALID_RAW,
			BETTER_AUTH_URL: undefined,
			VERCEL_URL: 'focusflow-preview.vercel.app'
		});
		expect(withPreviewOnly.BETTER_AUTH_URL).toBe('https://focusflow-preview.vercel.app');

		const withTrailingSlash = parseServerEnv({
			...VALID_RAW,
			BETTER_AUTH_URL: 'https://focusflow.example.com/'
		});
		expect(withTrailingSlash.BETTER_AUTH_URL).toBe('https://focusflow.example.com');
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
