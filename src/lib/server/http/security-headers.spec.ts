import { describe, expect, it } from 'vitest';
import { withSecurityHeaders } from './security-headers';

describe('withSecurityHeaders', () => {
	it('preserves multi-value Set-Cookie headers while adding security headers', () => {
		const originalHeaders = new Headers();
		originalHeaders.append('set-cookie', 'a=1; HttpOnly; Path=/');
		originalHeaders.append('set-cookie', 'b=2; HttpOnly; Path=/');

		const base = new Response('ok', { status: 200, headers: originalHeaders });
		const wrapped = withSecurityHeaders(base, { noStore: true });

		expect(wrapped.headers.get('X-Frame-Options')).toBe('DENY');
		expect(wrapped.headers.get('X-Content-Type-Options')).toBe('nosniff');
		expect(wrapped.headers.get('Cache-Control')).toBe('private, no-store');
		expect(wrapped.headers.getSetCookie()).toEqual([
			'a=1; HttpOnly; Path=/',
			'b=2; HttpOnly; Path=/'
		]);
	});
});
