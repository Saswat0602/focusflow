/**
 * Attaches security headers cleanly even when the underlying Response has immutable headers
 * (for example, Fetch/Auth responses returned directly by Better Auth handlers).
 * Preserves multi-value Set-Cookie headers by copying via Headers constructor.
 */
export function withSecurityHeaders(
	response: Response,
	options: { noStore?: boolean } = {}
): Response {
	const headers = new Headers(response.headers);
	headers.set('X-Frame-Options', 'DENY');
	headers.set('X-Content-Type-Options', 'nosniff');
	headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
	if (options.noStore) {
		headers.set('Cache-Control', 'private, no-store');
	}

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
}
