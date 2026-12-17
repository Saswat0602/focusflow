import { describe, expect, it } from 'vitest';
import { maskIpAddress, sanitizeSessionList } from '#lib/server/auth/session-presenter.ts';

describe('session DTO sanitization', () => {
	it('masks IPv4 and IPv6 addresses cleanly', () => {
		expect(maskIpAddress('192.168.10.42')).toBe('192.168.10.xxx');
		expect(maskIpAddress('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe('2001:0db8:****');
		expect(maskIpAddress(null)).toBeNull();
	});

	it('strips secret session tokens and marks current session', () => {
		const rawSessions = [
			{
				id: 'sess-1',
				token: 'super-secret-cookie-token-1',
				userAgent: 'Chrome/130',
				ipAddress: '10.20.30.40',
				createdAt: new Date('2026-12-01T00:00:00Z'),
				expiresAt: new Date('2026-12-31T00:00:00Z')
			},
			{
				id: 'sess-2',
				token: 'super-secret-cookie-token-2',
				userAgent: 'Mobile Safari',
				ipAddress: null,
				createdAt: new Date('2026-12-02T00:00:00Z'),
				expiresAt: new Date('2027-01-01T00:00:00Z')
			}
		];

		const safe = sanitizeSessionList(rawSessions, 'sess-1');
		expect(safe).toHaveLength(2);
		expect(safe[0]).toEqual({
			id: 'sess-1',
			userAgent: 'Chrome/130',
			maskedIp: '10.20.30.xxx',
			createdAt: '2026-12-01T00:00:00.000Z',
			expiresAt: '2026-12-31T00:00:00.000Z',
			isCurrent: true
		});
		expect(JSON.stringify(safe)).not.toContain('super-secret-cookie-token');
	});
});
