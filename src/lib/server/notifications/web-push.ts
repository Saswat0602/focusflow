import { sendNotification, setVapidDetails } from 'web-push';
import type { Db } from 'mongodb';
import { getServerEnv } from '#lib/server/config/env.ts';
import {
	listUserPushSubscriptions,
	markPushFailure,
	markPushSuccess,
	prunePushEndpoint,
	type PushSubscriptionDocument
} from './subscription-repository.ts';

let vapidConfigured = false;

export function getPublicVapidKey(): string {
	return getServerEnv().VAPID_PUBLIC_KEY;
}

function ensureVapidConfigured(): boolean {
	const env = getServerEnv();
	if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
		return false;
	}
	if (!vapidConfigured) {
		const subject = env.VAPID_SUBJECT || `mailto:${env.EMAIL_USER}`;
		setVapidDetails(subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
		vapidConfigured = true;
	}
	return true;
}

export interface WebPushSendSummary {
	attempted: number;
	delivered: number;
	failed: number;
	pruned: number;
	error: string | null;
}

export interface WebPushPayload {
	title: string;
	body: string;
	taskId?: string;
	url?: string;
	tag?: string;
}

export type PushSenderFn = (sub: PushSubscriptionDocument, payload: string) => Promise<void>;

export async function sendWebPushToUser(
	userId: string,
	payload: WebPushPayload,
	deps: {
		db?: Db;
		isConfigured?: () => boolean;
		sender?: PushSenderFn;
	} = {}
): Promise<WebPushSendSummary> {
	const ready = deps.isConfigured ? deps.isConfigured() : ensureVapidConfigured();
	if (!ready) {
		return {
			attempted: 0,
			delivered: 0,
			failed: 0,
			pruned: 0,
			error: 'VAPID keys not configured'
		};
	}

	const subs = await listUserPushSubscriptions(userId, deps.db);
	if (subs.length === 0) {
		return { attempted: 0, delivered: 0, failed: 0, pruned: 0, error: null };
	}

	const serialized = JSON.stringify(payload);
	const sendFn: PushSenderFn =
		deps.sender ??
		(async (sub, body) => {
			await sendNotification(
				{
					endpoint: sub.endpoint,
					keys: sub.keys
				},
				body,
				{ TTL: 3600, urgency: 'high', timeout: 8000 }
			);
		});

	let delivered = 0;
	let failed = 0;
	let pruned = 0;
	let lastError: string | null = null;

	await Promise.all(
		subs.map(async (sub) => {
			try {
				await sendFn(sub, serialized);
				delivered += 1;
				await markPushSuccess(sub.endpoint, deps.db);
			} catch (err) {
				const statusCode =
					typeof err === 'object' && err !== null && 'statusCode' in err
						? Number(err.statusCode)
						: 0;

				if (statusCode === 404 || statusCode === 410) {
					pruned += 1;
					await prunePushEndpoint(sub.endpoint, deps.db);
				} else {
					failed += 1;
					const bodyDetail =
						typeof err === 'object' && err !== null && 'body' in err && typeof err.body === 'string'
							? err.body.trim().slice(0, 140)
							: '';
					const baseMsg = err instanceof Error ? err.message : 'Web push dispatch failed';
					lastError = statusCode
						? `HTTP ${statusCode}: ${bodyDetail || baseMsg}`
						: bodyDetail || baseMsg;
					await markPushFailure(sub.endpoint, deps.db);
				}
			}
		})
	);

	return {
		attempted: subs.length,
		delivered,
		failed,
		pruned,
		error: delivered > 0 ? null : lastError
	};
}
