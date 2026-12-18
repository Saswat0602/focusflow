import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import { COLLECTION_INDEXES, ensureIndexes } from './indexes';

describe('MongoDB collection indexes', () => {
	it('uses partialFilterExpression with deletedAt null type on unique task guards', () => {
		const idemp = COLLECTION_INDEXES.find(
			(i) => i.options.name === 'tasks_user_idempotency_unique'
		);
		const repeat = COLLECTION_INDEXES.find(
			(i) => i.options.name === 'tasks_user_repeat_source_unique'
		);

		expect(idemp?.options.unique).toBe(true);
		expect(idemp?.options.partialFilterExpression).toEqual({
			deletedAt: { $type: 'null' },
			idempotencyKey: { $type: 'string' }
		});
		expect(repeat?.options.unique).toBe(true);
		expect(repeat?.options.partialFilterExpression).toEqual({
			deletedAt: { $type: 'null' },
			repeatSourceId: { $type: 'string' }
		});
	});

	it('enforces unique endpoint on push_subscriptions and unique reminderId on notification_logs', () => {
		const pushEndpoint = COLLECTION_INDEXES.find((i) => i.options.name === 'push_endpoint_unique');
		const logReminder = COLLECTION_INDEXES.find((i) => i.options.name === 'logs_reminder_unique');

		expect(pushEndpoint?.collection).toBe('push_subscriptions');
		expect(pushEndpoint?.options.unique).toBe(true);
		expect(logReminder?.collection).toBe('notification_logs');
		expect(logReminder?.options.unique).toBe(true);
	});

	it('creates every declared index once per Db handle without repeating on subsequent calls', async () => {
		const createIndex = vi.fn().mockResolvedValue('ok');
		const fakeDb = {
			collection: vi.fn().mockReturnValue({ createIndex })
		} as unknown as Db;

		await ensureIndexes(fakeDb);
		await ensureIndexes(fakeDb);
		expect(createIndex).toHaveBeenCalledTimes(COLLECTION_INDEXES.length);
	});
});
