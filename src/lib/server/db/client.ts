import { MongoClient, type Db } from 'mongodb';
import { getServerEnv } from '#lib/server/config/env.ts';

declare global {
	var __focusflowMongoClientPromise: Promise<MongoClient> | undefined;
}

const CONNECT_MAX_ATTEMPTS = 5;
const RETRY_BASE_DELAY_MS = 250;

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function connectWithRetry(uri: string): Promise<MongoClient> {
	let lastError: unknown;

	for (let attempt = 1; attempt <= CONNECT_MAX_ATTEMPTS; attempt += 1) {
		const client = new MongoClient(uri, {
			maxPoolSize: 10,
			minPoolSize: 0,
			maxIdleTimeMS: 180_000,
			serverSelectionTimeoutMS: 12_000,
			connectTimeoutMS: 8_000,
			socketTimeoutMS: 20_000
		});

		try {
			await client.connect();
			return client;
		} catch (err: unknown) {
			lastError = err;
			await client.close().catch(() => undefined);
			if (attempt < CONNECT_MAX_ATTEMPTS) {
				await sleep(RETRY_BASE_DELAY_MS * attempt);
			}
		}
	}

	throw lastError instanceof Error ? lastError : new Error('Failed to connect to MongoDB Atlas');
}

/**
 * Returns a shared singleton MongoClient suitable for Vite HMR and Vercel serverless reuse.
 */
export function getMongoClient(): Promise<MongoClient> {
	if (!globalThis.__focusflowMongoClientPromise) {
		const { MONGODB_URI } = getServerEnv();
		globalThis.__focusflowMongoClientPromise = connectWithRetry(MONGODB_URI).catch(
			(err: unknown) => {
				globalThis.__focusflowMongoClientPromise = undefined;
				throw err;
			}
		);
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
