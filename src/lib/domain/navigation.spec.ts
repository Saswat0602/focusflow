import { describe, expect, it } from 'vitest';
import { sanitizeRedirectPath } from './navigation';

describe('sanitizeRedirectPath', () => {
	it('allows valid internal paths including query strings', () => {
		expect(sanitizeRedirectPath('/today?task=123')).toBe('/today?task=123');
		expect(sanitizeRedirectPath('/settings')).toBe('/settings');
	});

	it('rejects protocol-relative, backslash, and external URLs', () => {
		expect(sanitizeRedirectPath('//evil.com')).toBe('/');
		expect(sanitizeRedirectPath('/\\evil.com')).toBe('/');
		expect(sanitizeRedirectPath('https://evil.com/phish')).toBe('/');
		expect(sanitizeRedirectPath('javascript:alert(1)')).toBe('/');
		expect(sanitizeRedirectPath(null)).toBe('/');
	});
});
