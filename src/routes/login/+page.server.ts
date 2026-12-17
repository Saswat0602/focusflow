import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { sanitizeRedirectPath } from '#lib/domain/navigation.ts';

export const load: PageServerLoad = ({ locals, url }) => {
	const redirectTo = sanitizeRedirectPath(url.searchParams.get('redirectTo'));
	if (locals.user) {
		redirect(303, redirectTo);
	}

	const authError = url.searchParams.get('error');
	return {
		redirectTo,
		authError: authError ? 'Google sign-in could not be completed. Please try again.' : null
	};
};
