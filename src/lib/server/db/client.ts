import { MongoClient, type Db } from 'mongodb';
import { getServerEnv } from '#lib/server/config/env.ts';

declare global {
	var __focusflowMongoClientPromise: Promise<MongoClient> | undefined;
}

/**
 * Returns a shared singleton MongoClient suitable for Vite HMR and Vercel serverless reuse.
 */
export function getMongoClient(): Promise<MongoClient> {
	if (!globalThis.__focusflowMongoClientPromise) {
		const { MONGODB_URI } = getServerEnv();
		const client = new MongoClient(MONGODB_URI, {
			maxPoolSize: 10,
			minPoolSize: 0,
			serverSelectionTimeoutMS: 5000,
			connectTimeoutMS: 5000,
			socketTimeoutMS: 15000
		});

		globalThis.__focusflowMongoClientPromise = client.connect().catch((err: unknown) => {
			globalThis.__focusflowMongoClientPromise = undefined;
			throw err;
		});
	}

	return globalThis.__focusflowMongoClientPromise;
}

/**
 * Returns the configured FocusFlow MongoDB database handle.
 */
export async function getDb(): Promise<Db> {
	const client = await getMongoClient();
	const { MONGODB_DB_NAME } = getServerEnv();
	return client.db(MONGODB_DB_NAME);
}

/**
 * Verifies MongoDB Atlas connectivity with a lightweight ping command.
 */
export async function pingDatabase(): Promise<boolean> {
	const db = await getDb();
	const result = await db.command({ ping: 1 });
	return result.ok === 1;
}
