import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb } from '#lib/server/db/client.ts';
import {
	logDocToDto,
	subscribeUserLogStream,
	type NotificationLogDocument,
	type NotificationLogDto
} from '#lib/server/notifications/dispatcher.ts';

const activeStreamsPerUser = new Map<string, number>();
const MAX_STREAMS_PER_USER = 5;

export const GET: RequestHandler = ({ locals, request }) => {
	if (!locals.user) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const userId = locals.user.id;
	const currentCount = activeStreamsPerUser.get(userId) ?? 0;
	if (currentCount >= MAX_STREAMS_PER_USER) {
		return json({ error: 'Too many active notification streams' }, { status: 429 });
	}

	activeStreamsPerUser.set(userId, currentCount + 1);
	const lastEventId = request.headers.get('last-event-id')?.trim() || null;

	const encoder = new TextEncoder();
	let cleanup: (() => void) | null = null;

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			let closed = false;
			const sentIds = new Set<string>();

			const safeEnqueue = (chunk: string) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					closed = true;
				}
			};

			const emitLog = (log: NotificationLogDto) => {
				if (sentIds.has(log.id)) return;
				sentIds.add(log.id);
				if (sentIds.size > 200) {
					const oldest = sentIds.values().next().value;
					if (oldest) sentIds.delete(oldest);
				}
				safeEnqueue(`id: ${log.id}\nevent: reminder\ndata: ${JSON.stringify(log)}\n\n`);
			};

			let lastPollAt = new Date(Date.now() - 5000);

			try {
				const db = await getDb();
				const col = db.collection<NotificationLogDocument>('notification_logs');

				if (lastEventId) {
					const anchor = await col.findOne({ _id: lastEventId, userId });
					if (anchor) {
						lastPollAt = anchor.createdAt;
						const missed = await col
							.find({ userId, createdAt: { $gt: anchor.createdAt } })
							.sort({ createdAt: 1 })
							.limit(20)
							.toArray();
						for (const doc of missed) emitLog(logDocToDto(doc));
					}
				}
			} catch {
				// Continue streaming even if initial catch-up fails transiently
			}

			safeEnqueue(': connected\nretry: 15000\n\n');

			const unsub = subscribeUserLogStream(userId, emitLog);

			const heartbeatId = setInterval(() => {
				safeEnqueue(': keepalive\n\n');
			}, 25_000);

			let polling = false;
			const pollNewLogs = async () => {
				if (closed || polling) return;
				polling = true;
				try {
					const db = await getDb();
					const newer = await db
						.collection<NotificationLogDocument>('notification_logs')
						.find({ userId, createdAt: { $gt: lastPollAt } })
						.sort({ createdAt: 1 })
						.limit(20)
						.toArray();
					for (const doc of newer) {
						if (doc.createdAt > lastPollAt) lastPollAt = doc.createdAt;
						emitLog(logDocToDto(doc));
					}
				} catch {
					// Ignore transient DB errors inside poll interval
				} finally {
					polling = false;
				}
			};

			// Poll DB intermittently so serverless invocations also deliver cross-instance notifications
			const pollId = setInterval(() => {
				void pollNewLogs();
			}, 8000);

			// Gracefully close before serverless function timeouts cause HTTP 504 reconnect storms
			const maxLifetimeId = setTimeout(() => {
				cleanup?.();
			}, 45_000);

			cleanup = () => {
				if (closed) return;
				closed = true;
				clearInterval(heartbeatId);
				clearInterval(pollId);
				clearTimeout(maxLifetimeId);
				unsub();
				const count = activeStreamsPerUser.get(userId) ?? 1;
				if (count <= 1) activeStreamsPerUser.delete(userId);
				else activeStreamsPerUser.set(userId, count - 1);
				try {
					controller.close();
				} catch {
					// Already closed
				}
			};

			request.signal.addEventListener('abort', () => cleanup?.());
		},
		cancel() {
			cleanup?.();
		}
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache, no-transform',
			Connection: 'keep-alive',
			'X-Accel-Buffering': 'no'
		}
	});
};
