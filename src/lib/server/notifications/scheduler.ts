import type { Db } from 'mongodb';
import type { ReminderDto } from '#lib/domain/task.ts';
import { getServerEnv } from '#lib/server/config/env.ts';
import { getDb } from '#lib/server/db/client.ts';

interface SystemMetaDoc {
	_id: string;
	lastRunAt: Date;
	claimed: number;
	sent: number;
}

export interface BackgroundSchedulerStatus {
	qstashConfigured: boolean;
	lastCronRunAt: string | null;
	active: boolean;
}

const CRON_META_ID = 'cron_heartbeat';
const RECENT_CRON_WINDOW_MS = 10 * 60_000;
const QSTASH_MAX_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Records a successful execution of `/api/cron/reminders` so the UI can verify
 * whether background closed-tab delivery (Web Push + Email) is active.
 */
export async function recordCronHeartbeat(
	stats: { claimed: number; sent: number },
	dbOverride?: Db
): Promise<void> {
	try {
		const db = dbOverride ?? (await getDb());
		await db.collection<SystemMetaDoc>('system_meta').updateOne(
			{ _id: CRON_META_ID },
			{
				$set: {
					lastRunAt: new Date(),
					claimed: stats.claimed,
					sent: stats.sent
				}
			},
			{ upsert: true }
		);
	} catch {
		// Non-critical telemetry; never fail cron execution
	}
}

export async function getBackgroundSchedulerStatus(
	dbOverride?: Db
): Promise<BackgroundSchedulerStatus> {
	const env = getServerEnv();
	const qstashConfigured = Boolean(env.QSTASH_TOKEN);
	let lastCronRunAt: string | null = null;
	let recentCron = false;

	try {
		const db = dbOverride ?? (await getDb());
		const doc = await db.collection<SystemMetaDoc>('system_meta').findOne({ _id: CRON_META_ID });
		if (doc?.lastRunAt instanceof Date) {
			lastCronRunAt = doc.lastRunAt.toISOString();
			recentCron = Date.now() - doc.lastRunAt.getTime() <= RECENT_CRON_WINDOW_MS;
		}
	} catch {
		// Ignore transient DB read errors
	}

	return {
		qstashConfigured,
		lastCronRunAt,
		active: qstashConfigured || recentCron
	};
}

/**
 * Schedules exact-time serverless callbacks via Upstash QStash (when `QSTASH_TOKEN` is configured)
 * so pending reminders fire Web Push + Email even when all browser tabs & Chrome are closed.
 */
export async function scheduleReminderWakeups(
	reminders: readonly ReminderDto[],
	fetchImpl: typeof fetch = fetch
): Promise<number> {
	const env = getServerEnv();
	if (!env.QSTASH_TOKEN) return 0;

	const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, '');
	if (!baseUrl.startsWith('https://')) {
		// QStash requires a publicly reachable HTTPS destination URL
		return 0;
	}

	const nowMs = Date.now();
	const bucketEpochs = new Set<number>();
	for (const rem of reminders) {
		if (rem.status !== 'pending') continue;
		const triggerMs = Date.parse(rem.triggerAt);
		if (!Number.isFinite(triggerMs)) continue;
		if (triggerMs - nowMs > QSTASH_MAX_DELAY_MS) continue;
		const targetSec = Math.max(Math.floor((nowMs + 2000) / 1000), Math.ceil(triggerMs / 1000));
		bucketEpochs.add(targetSec);
	}

	if (bucketEpochs.size === 0) return 0;

	const qstashBase = env.QSTASH_URL.replace(/\/+$/, '');
	const targetUrl = `${baseUrl}/api/cron/reminders`;
	const publishEndpoint = `${qstashBase}/v2/publish/${targetUrl}`;

	let scheduled = 0;
	await Promise.all(
		Array.from(bucketEpochs)
			.slice(0, 5)
			.map(async (epochSec) => {
				try {
					const dedupMinute = Math.floor(epochSec / 60);
					const res = await fetchImpl(publishEndpoint, {
						method: 'POST',
						headers: {
							Authorization: `Bearer ${env.QSTASH_TOKEN}`,
							'Content-Type': 'application/json',
							'Upstash-Not-Before': String(epochSec),
							'Upstash-Deduplication-Id': `ff-rem-${dedupMinute}`,
							'Upstash-Retries': '3',
							'Upstash-Forward-Authorization': `Bearer ${env.CRON_SECRET}`
						},
						body: JSON.stringify({ triggerSec: epochSec }),
						signal: AbortSignal.timeout(2500)
					});
					if (res.ok) scheduled += 1;
				} catch {
					// Best-effort wakeup; daily/external cron & client tick still deliver
				}
			})
	);

	return scheduled;
}
