interface RateBucket {
	count: number;
	resetAt: number;
}

export interface RateLimitResult {
	allowed: boolean;
	remaining: number;
	retryAfterSeconds: number;
}

const DEFAULT_MAX_BUCKETS = 5000;

export class MemoryRateLimiter {
	private readonly buckets = new Map<string, RateBucket>();

	constructor(private readonly maxBuckets = DEFAULT_MAX_BUCKETS) {}

	check(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
		const existing = this.buckets.get(key);
		if (!existing || existing.resetAt <= now) {
			if (this.buckets.size >= this.maxBuckets) {
				this.evictExpired(now);
			}
			this.buckets.set(key, { count: 1, resetAt: now + windowMs });
			return {
				allowed: true,
				remaining: Math.max(0, limit - 1),
				retryAfterSeconds: Math.ceil(windowMs / 1000)
			};
		}

		if (existing.count >= limit) {
			return {
				allowed: false,
				remaining: 0,
				retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
			};
		}

		existing.count += 1;
		return {
			allowed: true,
			remaining: Math.max(0, limit - existing.count),
			retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
		};
	}

	private evictExpired(now: number): void {
		for (const [k, bucket] of this.buckets) {
			if (bucket.resetAt <= now) {
				this.buckets.delete(k);
			}
		}
		// If still full under sustained burst, drop oldest inserted entries cleanly
		if (this.buckets.size >= this.maxBuckets) {
			const toRemove = Math.ceil(this.maxBuckets * 0.2);
			let removed = 0;
			for (const k of this.buckets.keys()) {
				this.buckets.delete(k);
				removed += 1;
				if (removed >= toRemove) break;
			}
		}
	}
}

const sharedLimiter = new MemoryRateLimiter();

export function checkRateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
	return sharedLimiter.check(key, limit, windowMs);
}

export function extractClientIp(request: Request, fallbackAddress?: string): string {
	const forwarded = request.headers.get('x-forwarded-for');
	if (forwarded) {
		const first = forwarded.split(',')[0]?.trim();
		if (first) return first;
	}
	const realIp = request.headers.get('x-real-ip')?.trim();
	if (realIp) return realIp;
	return fallbackAddress || 'unknown';
}
