import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: './e2e',
	fullyParallel: false,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	workers: 1,
	reporter: 'list',
	use: {
		baseURL: 'http://localhost:4173',
		trace: 'on-first-retry'
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] }
		}
	],
	webServer: {
		command: 'npm run build && npx vite preview --port 4173 --strictPort',
		url: 'http://localhost:4173/login',
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
		env: {
			...process.env,
			MONGODB_URI:
				process.env.MONGODB_URI || 'mongodb+srv://e2e_user:e2e_pass@cluster.example.mongodb.net/',
			MONGODB_DB_NAME: process.env.MONGODB_DB_NAME || 'FocusFlow',
			BETTER_AUTH_SECRET:
				process.env.BETTER_AUTH_SECRET || 'e2e_placeholder_auth_secret_32_characters_long',
			BETTER_AUTH_URL: 'http://localhost:4173',
			GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || 'e2e-google-client-id',
			GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || 'e2e-google-client-secret',
			EMAIL_USER: process.env.EMAIL_USER || 'e2e@example.com',
			EMAIL_PASS: process.env.EMAIL_PASS || 'e2e-app-password',
			SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
			SMTP_PORT: process.env.SMTP_PORT || '587',
			CRON_SECRET: process.env.CRON_SECRET || 'e2e_placeholder_cron_secret_32_characters'
		}
	}
});
