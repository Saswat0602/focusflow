import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { normalizeTimeZone, type TaskDto } from '#lib/domain/task.ts';
import { getDb } from '#lib/server/db/client.ts';
import { listTasks } from '#lib/server/tasks/task-repository.ts';
import type { PreferencesSnapshot } from '#lib/stores/preferences.svelte.ts';

export const load: LayoutServerLoad = async ({ locals, url, cookies }) => {
	if (!locals.user || !locals.session) {
		const target = `${url.pathname}${url.search}`;
		redirect(303, `/login?redirectTo=${encodeURIComponent(target)}`);
	}
	const user = locals.user;

	const cookieTz = normalizeTimeZone(cookies.get('ff_tz'), 'UTC');
	let initialTasks: TaskDto[] = [];
	let dbUnavailable = false;
	const initialPreferences: PreferencesSnapshot = {
		theme: 'dark',
		timezone: cookieTz,
		timezoneMode: 'auto',
		soundEnabled: true,
		notificationEmail: user.email,
		notificationEmailVerified: true,
		pendingEmail: null,
		defaultChannels: { webPush: true, email: true },
		defaultReminderOffsetMinutes: 15
	};

	try {
		const [taskResult, prefDoc] = await Promise.all([
			listTasks(user.id, { includeTotal: false }),
			getDb().then((db) =>
				db
					.collection<{
						_id: string;
						theme?: 'dark' | 'light';
						timezone?: string;
						timezoneMode?: 'auto' | 'manual';
						soundEnabled?: boolean;
						notificationEmail?: string;
						notificationEmailVerified?: boolean;
						pendingEmailVerification?: { email?: string | null } | null;
						defaultChannels?: { webPush: boolean; email: boolean };
						defaultReminderOffsetMinutes?: number | null;
					}>('user_preferences')
					.findOne({ _id: user.id })
			)
		]);
		initialTasks = taskResult.tasks;

		if (prefDoc) {
			initialPreferences.theme = prefDoc.theme === 'light' ? 'light' : 'dark';
			initialPreferences.timezone = normalizeTimeZone(prefDoc.timezone, cookieTz);
			initialPreferences.timezoneMode = prefDoc.timezoneMode === 'manual' ? 'manual' : 'auto';
			initialPreferences.soundEnabled = prefDoc.soundEnabled ?? true;
			initialPreferences.notificationEmail = prefDoc.notificationEmail || user.email;
			initialPreferences.notificationEmailVerified = prefDoc.notificationEmailVerified ?? true;
			initialPreferences.pendingEmail = prefDoc.pendingEmailVerification?.email ?? null;
			if (prefDoc.defaultChannels) {
				initialPreferences.defaultChannels = prefDoc.defaultChannels;
			}
			if (prefDoc.defaultReminderOffsetMinutes !== undefined) {
				initialPreferences.defaultReminderOffsetMinutes = prefDoc.defaultReminderOffsetMinutes;
			}
		}
	} catch {
		dbUnavailable = true;
	}

	return {
		user: {
			id: user.id,
			name: user.name,
			email: user.email,
			image: user.image ?? null
		},
		initialTasks,
		initialPreferences,
		dbUnavailable
	};
};
