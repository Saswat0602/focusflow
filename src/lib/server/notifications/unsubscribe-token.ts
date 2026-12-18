import crypto from 'node:crypto';

const TOKEN_VERSION = 'v1';

function computeSignature(userId: string, secret: string): string {
	return crypto
		.createHmac('sha256', secret)
		.update(`focusflow-email-unsub:${TOKEN_VERSION}:${userId}`)
		.digest('base64url');
}

/**
 * Generates a stateless, HMAC-signed unsubscribe token bound to a userId.
 */
export function createUnsubscribeToken(userId: string, secret: string): string {
	const encodedUser = Buffer.from(userId, 'utf8').toString('base64url');
	const sig = computeSignature(userId, secret);
	return `${TOKEN_VERSION}.${encodedUser}.${sig}`;
}

/**
 * Verifies an unsubscribe token in constant time and returns the userId, or null if invalid.
 */
export function verifyUnsubscribeToken(token: string | null, secret: string): string | null {
	if (!token) return null;
	const parts = token.split('.');
	if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;

	const [, encodedUser, providedSig] = parts;
	if (!encodedUser || !providedSig) return null;

	let userId: string;
	try {
		userId = Buffer.from(encodedUser, 'base64url').toString('utf8');
	} catch {
		return null;
	}
	if (!userId) return null;

	const expectedSig = computeSignature(userId, secret);
	const expectedBuf = Buffer.from(expectedSig, 'utf8');
	const providedBuf = Buffer.from(providedSig, 'utf8');
	if (expectedBuf.length !== providedBuf.length) return null;
	if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) return null;

	return userId;
}

/**
 * Builds an HTTPS one-click unsubscribe URL, or null for non-HTTPS origins (e.g. localhost).
 */
export function buildHttpsUnsubscribeUrl(
	appBaseUrl: string,
	userId: string,
	secret: string
): string | null {
	let parsed: URL;
	try {
		parsed = new URL(appBaseUrl);
	} catch {
		return null;
	}
	if (parsed.protocol !== 'https:') return null;

	const token = createUnsubscribeToken(userId, secret);
	const cleanOrigin = parsed.origin.replace(/\/+$/, '');
	return `${cleanOrigin}/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
}
