import { describe, expect, it } from 'vitest';
import { MemoryRateLimiter, extractClientIp } from './rate-limit';

describe('MemoryRateLimiter', () => {
	it('blocks requests exceeding limit within window and resets after expiry', () => {
		const limiter = new MemoryRateLimiter(10);
		const t0 = 1_000_000;

		expect(limiter.check('user:1', 2, 60_000, t0).allowed).toBe(true);
		expect(limiter.check('user:1', 2, 60_000, t0 + 100).allowed).toBe(true);

		const blocked = limiter.check('user:1', 2, 60_000, t0 + 200);
		expect(blocked.allowed).toBe(false);
		expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(59);

		const reset = limiter.check('user:1', 2, 60_000, t0 + 60_001);
		expect(reset.allowed).toBe(true);
	});

	it('evicts expired buckets when capacity is reached', () => {
		const limiter = new MemoryRateLimiter(3);
		limiter.check('k1', 5, 1000, 100);
		limiter.check('k2', 5, 1000, 100);
		limiter.check('k3', 5, 1000, 100);
		const next = limiter.check('k4', 5, 1000, 2000);
		expect(next.allowed).toBe(true);
	});

	it('extracts first forwarded IP safely', () => {
		const req = new Request('https://example.com', {
			headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' }
		});
		expect(extractClientIp(req, '127.0.0.1')).toBe('203.0.113.10');
	});
});
