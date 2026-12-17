import crypto from 'node:crypto';

/**
 * Compares incoming Authorization header against expected Bearer secret using
 * fixed-length SHA-256 digests + timingSafeEqual (prevents RangeError & timing leaks).
 */
export function verifyCronBearerToken(authHeader: string | null, expectedSecret: string): boolean {
	if (!authHeader || !expectedSecret) return false;
	const expected = `Bearer ${expectedSecret}`;
	const actualDigest = crypto.createHash('sha256').update(authHeader).digest();
	const expectedDigest = crypto.createHash('sha256').update(expected).digest();
	return crypto.timingSafeEqual(actualDigest, expectedDigest);
}
