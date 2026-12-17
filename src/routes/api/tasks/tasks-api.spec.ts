import { describe, expect, it } from 'vitest';
import { CreateTaskSchema, UpdateTaskSchema } from '#lib/domain/task.ts';
import { validatePayload, validateUuid } from '#lib/server/http/api-response.ts';

describe('Task API validation helpers', () => {
	it('accepts valid UUID v4 task ids and rejects non-UUIDs', () => {
		expect(validateUuid('11111111-1111-4111-8111-111111111111')).toBe(
			'11111111-1111-4111-8111-111111111111'
		);
		expect(validateUuid('not-a-uuid')).toBeNull();
		expect(validateUuid(undefined)).toBeNull();
	});

	it('returns 422 structured errors on invalid CreateTask payloads', async () => {
		const res = validatePayload(CreateTaskSchema, {
			title: '   ',
			priority: 'invalid-prio'
		});
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.response.status).toBe(422);
			const body = (await res.response.json()) as { error: string };
			expect(body.error).toBe('Validation failed');
		}
	});

	it('validates UpdateTask payloads including offline elapsed deltas and snooze', () => {
		const res = validatePayload(UpdateTaskSchema, {
			status: 'completed',
			expectedVersion: 3,
			mutationId: 'mut-123',
			offlineElapsedDeltaSeconds: 120,
			snoozeMinutes: 10
		});
		expect(res.ok).toBe(true);
	});
});
