import { describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import {
	isPrivateOrReservedIp,
	validatePushEndpointUrl,
	type PushSubscriptionDocument
} from './subscription-repository.ts';
import { sendWebPushToUser } from './web-push.ts';

describe('web-push SSRF & pruning safeguards', () => {
	it('blocks localhost, private IP literals, and DNS records pointing to private IPs', async () => {
		expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
		expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
		expect(isPrivateOrReservedIp('::1')).toBe(true);
		expect(isPrivateOrReservedIp('142.250.190.78')).toBe(false);

		const httpBlocked = await validatePushEndpointUrl('http://fcm.googleapis.com/send');
		expect(httpBlocked.ok).toBe(false);

		const ipBlocked = await validatePushEndpointUrl('https://169.254.169.254/latest');
		expect(ipBlocked.ok).toBe(false);

		const dnsBlocked = await validatePushEndpointUrl('https://evil.example.com/push', async () =>
			Promise.resolve([{ address: '10.0.0.5' }])
		);
		expect(dnsBlocked.ok).toBe(false);

		const allowed = await validatePushEndpointUrl(
			'https://fcm.googleapis.com/fcm/send/abc',
			async () => Promise.resolve([{ address: '142.250.190.78' }])
		);
		expect(allowed.ok).toBe(true);
	});

	it('prunes 410 Gone endpoints automatically while delivering to valid ones', async () => {
		const subs: PushSubscriptionDocument[] = [
			{
				_id: 's1',
				userId: 'u1',
				endpoint: 'https://fcm.googleapis.com/dead',
				keys: { p256dh: 'k1', auth: 'a1' },
				deviceLabel: 'Old Phone',
				failureCount: 0,
				lastSuccessAt: null,
				createdAt: new Date(),
				updatedAt: new Date()
			},
			{
				_id: 's2',
				userId: 'u1',
				endpoint: 'https://fcm.googleapis.com/alive',
				keys: { p256dh: 'k2', auth: 'a2' },
				deviceLabel: 'Laptop',
				failureCount: 0,
				lastSuccessAt: null,
				createdAt: new Date(),
				updatedAt: new Date()
			}
		];

		const fakeDb = {
			collection: () => ({
				find: () => ({
					sort: () => ({
						toArray: () => Promise.resolve([...subs])
					})
				}),
				deleteOne: ({ endpoint }: { endpoint: string }) => {
					const idx = subs.findIndex((s) => s.endpoint === endpoint);
					if (idx >= 0) subs.splice(idx, 1);
					return Promise.resolve({ deletedCount: idx >= 0 ? 1 : 0 });
				},
				updateOne: () => Promise.resolve({ modifiedCount: 1 })
			})
		} as unknown as Db;

		const summary = await sendWebPushToUser(
			'u1',
			{ title: 'Test', body: 'Hello' },
			{
				db: fakeDb,
				isConfigured: () => true,
				sender: async (sub) => {
					if (sub.endpoint.endsWith('/dead')) {
						return Promise.reject(Object.assign(new Error('Gone'), { statusCode: 410 }));
					}
					return Promise.resolve();
				}
			}
		);

		expect(summary.attempted).toBe(2);
		expect(summary.delivered).toBe(1);
		expect(summary.pruned).toBe(1);
		expect(subs).toHaveLength(1);
		expect(subs[0]?.endpoint).toBe('https://fcm.googleapis.com/alive');
	});
});
