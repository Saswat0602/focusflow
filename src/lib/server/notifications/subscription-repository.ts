import dns from 'node:dns/promises';
import net from 'node:net';
import type { Db } from 'mongodb';
import { getDb } from '#lib/server/db/client.ts';

export interface PushSubscriptionDocument {
	_id: string;
	userId: string;
	endpoint: string;
	keys: {
		p256dh: string;
		auth: string;
	};
	deviceLabel: string;
	failureCount: number;
	lastSuccessAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
}

export function isPrivateOrReservedIp(ip: string): boolean {
	const cleaned = ip.trim().toLowerCase();
	if (net.isIPv4(cleaned)) {
		const parts = cleaned.split('.').map((p) => Number.parseInt(p, 10));
		const [a = 0, b = 0] = parts;
		if (a === 0 || a === 10 || a === 127) return true;
		if (a === 169 && b === 254) return true; // link-local / cloud metadata
		if (a === 172 && b >= 16 && b <= 31) return true;
		if (a === 192 && b === 168) return true;
		if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
		if (a >= 224) return true;
		return false;
	}

	if (net.isIPv6(cleaned)) {
		if (cleaned === '::' || cleaned === '::1') return true;
		if (cleaned.startsWith('::ffff:')) {
			return isPrivateOrReservedIp(cleaned.slice(7));
		}
		if (cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) {
			return true;
		}
		return false;
	}

	return true;
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string }>>;

/**
 * Validates Web Push endpoint URLs against SSRF (requires HTTPS, blocks IP literals,
 * local domains, and any DNS record resolving to private/loopback/link-local addresses).
 */
export async function validatePushEndpointUrl(
	rawUrl: string,
	lookup: DnsLookupFn = (host) => dns.lookup(host, { all: true })
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return { ok: false, reason: 'Invalid endpoint URL' };
	}

	if (parsed.protocol !== 'https:') {
		return { ok: false, reason: 'Push endpoint must use HTTPS' };
	}
	if (parsed.username || parsed.password) {
		return { ok: false, reason: 'Push endpoint must not include credentials' };
	}

	const host = parsed.hostname.toLowerCase();
	if (
		!host ||
		host === 'localhost' ||
		host.endsWith('.local') ||
		host.endsWith('.internal') ||
		net.isIP(host) !== 0
	) {
		return { ok: false, reason: 'Disallowed push endpoint host' };
	}

	try {
		const records = await lookup(host);
		if (!records.length) {
			return { ok: false, reason: 'Push endpoint host did not resolve' };
		}
		for (const rec of records) {
			if (isPrivateOrReservedIp(rec.address)) {
				return { ok: false, reason: 'Push endpoint resolved to a restricted network address' };
			}
		}
	} catch {
		return { ok: false, reason: 'Unable to resolve push endpoint host' };
	}

	return { ok: true, url: parsed };
}

export async function upsertPushSubscription(
	userId: string,
	input: {
		endpoint: string;
		keys: { p256dh: string; auth: string };
		deviceLabel: string;
	},
	dbOverride?: Db
): Promise<PushSubscriptionDocument> {
	const db = dbOverride ?? (await getDb());
	const col = db.collection<PushSubscriptionDocument>('push_subscriptions');
	const now = new Date();

	const doc = await col.findOneAndUpdate(
		{ endpoint: input.endpoint },
		{
			$set: {
				userId,
				keys: input.keys,
				deviceLabel: input.deviceLabel,
				failureCount: 0,
				updatedAt: now
			},
			$setOnInsert: {
				_id: crypto.randomUUID(),
				lastSuccessAt: null,
				createdAt: now
			}
		},
		{ upsert: true, returnDocument: 'after' }
	);

	return (
		doc ?? {
			_id: crypto.randomUUID(),
			userId,
			endpoint: input.endpoint,
			keys: input.keys,
			deviceLabel: input.deviceLabel,
			failureCount: 0,
			lastSuccessAt: null,
			createdAt: now,
			updatedAt: now
		}
	);
}

export async function listUserPushSubscriptions(
	userId: string,
	dbOverride?: Db
): Promise<PushSubscriptionDocument[]> {
	const db = dbOverride ?? (await getDb());
	return db
		.collection<PushSubscriptionDocument>('push_subscriptions')
		.find({ userId })
		.sort({ updatedAt: -1 })
		.toArray();
}

export async function removeUserPushSubscription(
	userId: string,
	selector: { endpoint?: string; id?: string },
	dbOverride?: Db
): Promise<boolean> {
	const db = dbOverride ?? (await getDb());
	const col = db.collection<PushSubscriptionDocument>('push_subscriptions');
	if (selector.endpoint) {
		const res = await col.deleteOne({ endpoint: selector.endpoint, userId });
		return res.deletedCount > 0;
	}
	if (selector.id) {
		const res = await col.deleteOne({ _id: selector.id, userId });
		return res.deletedCount > 0;
	}
	return false;
}

export async function prunePushEndpoint(endpoint: string, dbOverride?: Db): Promise<void> {
	const db = dbOverride ?? (await getDb());
	await db.collection<PushSubscriptionDocument>('push_subscriptions').deleteOne({ endpoint });
}

export async function markPushSuccess(endpoint: string, dbOverride?: Db): Promise<void> {
	const db = dbOverride ?? (await getDb());
	await db
		.collection<PushSubscriptionDocument>('push_subscriptions')
		.updateOne({ endpoint }, { $set: { lastSuccessAt: new Date(), failureCount: 0 } });
}

export async function markPushFailure(endpoint: string, dbOverride?: Db): Promise<void> {
	const db = dbOverride ?? (await getDb());
	await db
		.collection<PushSubscriptionDocument>('push_subscriptions')
		.updateOne({ endpoint }, { $inc: { failureCount: 1 }, $set: { updatedAt: new Date() } });
}
