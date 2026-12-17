/**
 * Validates post-login redirect targets to prevent open-redirect vulnerabilities.
 * Only relative same-origin paths beginning with a single '/' are permitted.
 */
export function sanitizeRedirectPath(raw: string | null | undefined): string {
	if (!raw) return '/';
	const trimmed = raw.trim();
	if (!trimmed.startsWith('/')) return '/';
	if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/';
	if (trimmed.includes('://')) return '/';
	return trimmed;
}
