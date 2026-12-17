import type { PageServerLoad } from './$types';
import { normalizeTimeZone } from '#lib/domain/task.ts';
import { getOrCreatePreferences } from '#lib/server/preferences/preferences-repository.ts';

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const user = locals.user!;
	const cookieTz = normalizeTimeZone(cookies.get('ff_tz'), 'UTC');
	try {
		const prefs = await getOrCreatePreferences(user.id, user.email, cookieTz);
		return { prefs };
	} catch {
		return { prefs: null };
	}
};
