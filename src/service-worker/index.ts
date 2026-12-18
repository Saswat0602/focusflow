import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';

const CACHE_NAME = `focusflow-static-${version}`;
const OFFLINE_FALLBACK = '/offline';

function withLeadingSlash(assetPath: string): string {
	return assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
}

const PRECACHE_ASSETS: string[] = Array.from(
	new Set([
		...immutable.map((item) => withLeadingSlash(item.path)),
		...assets.map((item) => withLeadingSlash(item.path)),
		...prerendered.map((item) => withLeadingSlash(item.path))
	])
);

const STATIC_ASSET_SET = new Set(PRECACHE_ASSETS);

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE_NAME);
			await cache.addAll(PRECACHE_ASSETS);
			await self.skipWaiting();
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
			await self.clients.claim();
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;

	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;

	// Never cache API endpoints, Better Auth callbacks, SSE streams, or private payloads
	if (url.pathname.startsWith('/api/')) return;

	if (STATIC_ASSET_SET.has(url.pathname) && url.pathname !== OFFLINE_FALLBACK) {
		event.respondWith(
			(async () => {
				const cache = await caches.open(CACHE_NAME);
				const cached = await cache.match(req);
				if (cached) return cached;
				const network = await fetch(req);
				if (network.ok) {
					void cache.put(req, network.clone());
				}
				return network;
			})()
		);
		return;
	}

	// Authenticated navigation requests stay network-only, falling back to unauthenticated /offline shell
	if (req.mode === 'navigate') {
		event.respondWith(
			(async () => {
				try {
					return await fetch(req);
				} catch {
					const cache = await caches.open(CACHE_NAME);
					const offline = await cache.match(OFFLINE_FALLBACK);
					if (offline) return offline;
					return new Response('Offline', {
						status: 503,
						headers: { 'Content-Type': 'text/plain' }
					});
				}
			})()
		);
	}
});

interface PushPayload {
	title?: string;
	body?: string;
	taskId?: string;
	url?: string;
	tag?: string;
}

self.addEventListener('push', (event) => {
	if (!event.data) return;

	let payload: PushPayload;
	try {
		payload = event.data.json() as PushPayload;
	} catch {
		payload = { title: 'FocusFlow Reminder', body: event.data.text() };
	}

	const title = payload.title || 'FocusFlow Reminder';
	const body = payload.body || 'Scheduled task reminder';
	const tag = payload.tag || payload.taskId || `focusflow-reminder-${Date.now()}`;
	const targetUrl =
		payload.url || (payload.taskId ? `/today?task=${encodeURIComponent(payload.taskId)}` : '/');
	const iconUrl = new URL('/icons/icon-192.png', self.location.origin).href;
	const badgeUrl = new URL('/icons/badge-96.png', self.location.origin).href;
	const data = {
		url: targetUrl,
		taskId: payload.taskId ?? null
	};

	event.waitUntil(
		(async () => {
			try {
				await self.registration.showNotification(title, {
					body,
					icon: iconUrl,
					badge: badgeUrl,
					tag,
					renotify: true,
					data,
					actions: payload.taskId
						? [
								{ action: 'complete', title: 'Mark Done' },
								{ action: 'snooze', title: 'Snooze 10m' }
							]
						: []
				} as NotificationOptions);
			} catch {
				// Fallback for mobile WebViews / iOS Safari if action buttons or badge options are rejected
				await self.registration.showNotification(title, {
					body,
					icon: iconUrl,
					tag,
					data
				});
			}
		})()
	);
});

async function handleTaskNotificationAction(
	taskId: string,
	action: 'complete' | 'snooze'
): Promise<void> {
	const body =
		action === 'complete'
			? { status: 'completed', mutationId: crypto.randomUUID() }
			: { snoozeMinutes: 10, mutationId: crypto.randomUUID() };

	await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, {
		method: 'PATCH',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	}).catch(() => undefined);
}

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const data = (event.notification.data ?? {}) as { url?: string; taskId?: string | null };
	const targetUrl = data.url || '/';

	if ((event.action === 'complete' || event.action === 'snooze') && data.taskId) {
		event.waitUntil(handleTaskNotificationAction(data.taskId, event.action));
		return;
	}

	event.waitUntil(
		(async () => {
			const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
			for (const client of allClients) {
				if ('focus' in client) {
					await client.focus();
					if ('navigate' in client) {
						await client.navigate(targetUrl).catch(() => undefined);
					}
					return;
				}
			}
			await self.clients.openWindow(targetUrl);
		})()
	);
});
