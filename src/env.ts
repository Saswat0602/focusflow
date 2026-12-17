import { defineEnvVars } from '@sveltejs/kit/env';

const optionalString = (value: string | undefined): string | undefined => value;

export const variables = defineEnvVars({
	MONGODB_URI: { schema: optionalString },
	MONGODB_DB_NAME: { schema: optionalString },
	BETTER_AUTH_SECRET: { schema: optionalString },
	BETTER_AUTH_URL: { schema: optionalString },
	VERCEL_PROJECT_PRODUCTION_URL: { schema: optionalString },
	VERCEL_URL: { schema: optionalString },
	GOOGLE_CLIENT_ID: { schema: optionalString },
	GOOGLE_CLIENT_SECRET: { schema: optionalString },
	GOOGLE_REDIRECT_URI: { schema: optionalString },
	EMAIL_USER: { schema: optionalString },
	EMAIL_PASS: { schema: optionalString },
	SMTP_HOST: { schema: optionalString },
	SMTP_PORT: { schema: optionalString },
	CRON_SECRET: { schema: optionalString },
	VAPID_PUBLIC_KEY: { schema: optionalString },
	VAPID_PRIVATE_KEY: { schema: optionalString },
	VAPID_SUBJECT: { schema: optionalString }
});
