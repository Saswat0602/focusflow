import { redirect } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, url }) => {
	if (!locals.user || !locals.session) {
		const target = `${url.pathname}${url.search}`;
		redirect(303, `/login?redirectTo=${encodeURIComponent(target)}`);
	}

	return {
		user: {
			id: locals.user.id,
			name: locals.user.name,
			email: locals.user.email,
			image: locals.user.image ?? null
		}
	};
};
