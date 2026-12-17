import { json, type Cookies } from '@sveltejs/kit';
import { z } from 'zod';
import { normalizeTimeZone } from '#lib/domain/task.ts';
import { getDb } from '#lib/server/db/client.ts';
import { checkRateLimit, extractClientIp } from './rate-limit.ts';

const UuidSchema = z.uuid();

export function validateUuid(raw: string | undefined): string | null {
	const parsed = UuidSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export async function parseJsonBody(
	request: Request
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
	try {
		const data: unknown = await request.json();
		return { ok: true, data };
	} catch {
		return {
			ok: false,
			response: json({ error: 'Invalid JSON request body' }, { status: 400 })
		};
	}
}

export function validatePayload<T>(
	schema: z.ZodType<T>,
	raw: unknown
): { ok: true; data: T } | { ok: false; response: Response } {
	const parsed = schema.safeParse(raw);
	if (!parsed.success) {
		return {
			ok: false,
			response: json(
				{ error: 'Validation failed', details: z.flattenError(parsed.error) },
				{ status: 422 }
			)
		};
	}
	return { ok: true, data: parsed.data };
}

export function enforceUserRateLimit(
	scope: string,
	userId: string,
	request: Request,
	fallbackIp: string,
	limit = 60,
	windowMs = 60_000
): Response | null {
	const ip = extractClientIp(request, fallbackIp);
	const result = checkRateLimit(`${scope}:${userId}:${ip}`, limit, windowMs);
	if (!result.allowed) {
		return json(
			{ error: 'Rate limit exceeded. Please try again shortly.' },
			{
				status: 429,
				headers: { 'Retry-After': String(result.retryAfterSeconds) }
			}
		);
	}
	return null;
}

export async function resolveUserTimeZone(userId: string, cookies: Cookies): Promise<string> {
	const cookieTz = cookies.get('ff_tz');
	try {
		const db = await getDb();
		const prefs = await db
			.collection<{ _id: string; timezone?: string }>('user_preferences')
			.findOne({ _id: userId }, { projection: { timezone: 1 } });
		if (prefs?.timezone) {
			return normalizeTimeZone(prefs.timezone, normalizeTimeZone(cookieTz, 'UTC'));
		}
	} catch {
		// Fall back cleanly to cookie timezone when preferences document does not exist yet
	}
	return normalizeTimeZone(cookieTz, 'UTC');
}
