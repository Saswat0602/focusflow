import type { CreateIndexesOptions, Db, IndexSpecification } from 'mongodb';
import { getDb } from './client';

export interface CollectionIndexSpec {
	collection: string;
	key: IndexSpecification;
	options: CreateIndexesOptions;
}

export const COLLECTION_INDEXES: readonly CollectionIndexSpec[] = [
	{
		collection: 'tasks',
		key: { userId: 1, deletedAt: 1, status: 1, deadlineAt: 1 },
		options: { name: 'tasks_user_active_deadline' }
	},
	{
		collection: 'tasks',
		key: { userId: 1, deletedAt: 1, updatedAt: -1 },
		options: { name: 'tasks_user_active_updated' }
	},
	{
		collection: 'tasks',
		key: { userId: 1, idempotencyKey: 1 },
		options: {
			name: 'tasks_user_idempotency_unique',
			unique: true,
			partialFilterExpression: {
				deletedAt: { $type: 'null' },
				idempotencyKey: { $type: 'string' }
			}
		}
	},
	{
		collection: 'tasks',
		key: { userId: 1, repeatSourceId: 1 },
		options: {
			name: 'tasks_user_repeat_source_unique',
			unique: true,
			partialFilterExpression: {
				deletedAt: { $type: 'null' },
				repeatSourceId: { $type: 'string' }
			}
		}
	},
	{
		collection: 'task_reminders',
		key: { status: 1, triggerAt: 1 },
		options: {
			name: 'reminders_due_dispatch',
			partialFilterExpression: {
				deletedAt: { $type: 'null' }
			}
		}
	},
	{
		collection: 'task_reminders',
		key: { status: 1, processingAt: 1 },
		options: { name: 'reminders_stale_lock' }
	},
	{
		collection: 'task_reminders',
		key: { userId: 1, taskId: 1 },
		options: { name: 'reminders_user_task' }
	},
	{
		collection: 'mutation_receipts',
		key: { userId: 1, mutationId: 1 },
		options: { name: 'receipts_user_mutation_unique', unique: true }
	},
	{
		collection: 'mutation_receipts',
		key: { createdAt: 1 },
		options: { name: 'receipts_ttl_24h', expireAfterSeconds: 86400 }
	},
	{
		collection: 'push_subscriptions',
		key: { endpoint: 1 },
		options: { name: 'push_endpoint_unique', unique: true }
	},
	{
		collection: 'push_subscriptions',
		key: { userId: 1 },
		options: { name: 'push_user' }
	},
	{
		collection: 'notification_logs',
		key: { reminderId: 1 },
		options: { name: 'logs_reminder_unique', unique: true }
	},
	{
		collection: 'notification_logs',
		key: { userId: 1, createdAt: -1 },
		options: { name: 'logs_user_created' }
	}
];

let ensurePromise: Promise<void> | null = null;

/**
 * Ensures all FocusFlow MongoDB indexes exist idempotently once per server instance.
 */
export async function ensureIndexes(dbOverride?: Db): Promise<void> {
	if (dbOverride) {
		await Promise.all(
			COLLECTION_INDEXES.map(({ collection, key, options }) =>
				dbOverride.collection(collection).createIndex(key, options)
			)
		);
		return;
	}

	if (!ensurePromise) {
		ensurePromise = (async () => {
			const db = await getDb();
			await Promise.all(
				COLLECTION_INDEXES.map(({ collection, key, options }) =>
					db.collection(collection).createIndex(key, options)
				)
			);
		})().catch((err: unknown) => {
			ensurePromise = null;
			throw err;
		});
	}

	await ensurePromise;
}
