export type PushPermissionStatus = 'unsupported' | 'default' | 'granted' | 'denied';

export const INSTALL_DISMISS_STORAGE_KEY = 'focusflow_pwa_install_dismissed_at';
export const SYNCED_PUSH_ENDPOINT_KEY = 'focusflow_synced_push_endpoint';

export interface PushDeviceSummary {
	id: string;
	deviceLabel: string;
	lastSuccessAt: string | null;
	updatedAt: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const cleaned = base64String.trim();
	const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
	const base64 = (cleaned + padding).replaceAll('-', '+').replaceAll('_', '/');
	const rawData = window.atob(base64);
	const buffer = new ArrayBuffer(rawData.length);
	const output = new Uint8Array(buffer);
	for (let i = 0; i < rawData.length; i += 1) {
		output[i] = rawData.charCodeAt(i);
	}
	return output;
}

function applicationServerKeysMatch(
	existingKey: ArrayBuffer | null | undefined,
	expectedKey: Uint8Array
): boolean {
	if (!existingKey) return true;
	const existingBytes = new Uint8Array(existingKey);
	if (existingBytes.length !== expectedKey.length) return false;
	for (let i = 0; i < expectedKey.length; i += 1) {
		if (existingBytes[i] !== expectedKey[i]) return false;
	}
	return true;
}

async function getReadyServiceWorkerRegistration(
	timeoutMs = 8000
): Promise<ServiceWorkerRegistration | null> {
	if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;

	const existing = await navigator.serviceWorker.getRegistration().catch(() => undefined);
	if (!existing) {
		await navigator.serviceWorker.register('/service-worker.js').catch(() => undefined);
	}

	let timerId: ReturnType<typeof setTimeout> | null = null;
	try {
		return await Promise.race([
			navigator.serviceWorker.ready,
			new Promise<null>((resolve) => {
				timerId = setTimeout(() => resolve(null), timeoutMs);
			})
		]);
	} catch {
		return null;
	} finally {
		if (timerId) clearTimeout(timerId);
	}
}

export function clearSyncedPushEndpointMarker(): void {
	try {
		localStorage.removeItem(SYNCED_PUSH_ENDPOINT_KEY);
	} catch {
		// Ignore storage errors
	}
}

function readSyncedPushEndpointMarker(): string | null {
	try {
		return localStorage.getItem(SYNCED_PUSH_ENDPOINT_KEY);
	} catch {
		return null;
	}
}

function writeSyncedPushEndpointMarker(endpoint: string): void {
	try {
		localStorage.setItem(SYNCED_PUSH_ENDPOINT_KEY, endpoint);
	} catch {
		// Ignore storage errors
	}
}

export function getPushPermissionStatus(): PushPermissionStatus {
	if (
		typeof window === 'undefined' ||
		!('serviceWorker' in navigator) ||
		!('PushManager' in window) ||
		!('Notification' in window)
	) {
		return 'unsupported';
	}
	return Notification.permission;
}

export function isIosNeedsInstall(): boolean {
	if (typeof window === 'undefined') return false;
	const ua = navigator.userAgent;
	const isIos = /iPhone|iPad|iPod/i.test(ua);
	const isStandalone =
		window.matchMedia('(display-mode: standalone)').matches ||
		('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true);
	return isIos && !isStandalone;
}

export async function subscribeCurrentDevice(
	options: { interactive?: boolean; forceSync?: boolean } = {}
): Promise<{ ok: true; deviceLabel: string } | { ok: false; error: string }> {
	const interactive = options.interactive ?? true;
	const status = getPushPermissionStatus();
	if (status === 'unsupported') {
		return { ok: false, error: 'Web Push is not supported in this browser.' };
	}

	try {
		const permission =
			interactive && status !== 'granted' ? await Notification.requestPermission() : status;
		if (permission !== 'granted') {
			return { ok: false, error: 'Browser notification permission was not granted.' };
		}

		const registration = await getReadyServiceWorkerRegistration();
		if (!registration || !registration.pushManager) {
			return {
				ok: false,
				error: 'Service worker is not ready yet. Reload once and try again.'
			};
		}

		let subscription = await registration.pushManager.getSubscription();
		if (
			!interactive &&
			!options.forceSync &&
			subscription &&
			readSyncedPushEndpointMarker() === subscription.endpoint
		) {
			return { ok: true, deviceLabel: 'This Device' };
		}

		const keyRes = await fetch('/api/push/subscribe');
		if (!keyRes.ok) {
			return { ok: false, error: 'Failed to load Web Push configuration.' };
		}
		const { publicKey } = (await keyRes.json()) as { publicKey: string };
		if (!publicKey) {
			return { ok: false, error: 'Server VAPID public key is not configured.' };
		}

		const expectedKeyBytes = urlBase64ToUint8Array(publicKey);
		if (
			subscription &&
			!applicationServerKeysMatch(subscription.options?.applicationServerKey, expectedKeyBytes)
		) {
			await subscription.unsubscribe().catch(() => undefined);
			subscription = null;
		}

		if (!subscription) {
			subscription = await registration.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: expectedKeyBytes
			});
		}

		const jsonSub = subscription.toJSON();
		if (!jsonSub.endpoint || !jsonSub.keys?.p256dh || !jsonSub.keys?.auth) {
			return { ok: false, error: 'Browser returned an incomplete push subscription.' };
		}

		const saveRes = await fetch('/api/push/subscribe', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				endpoint: jsonSub.endpoint,
				keys: {
					p256dh: jsonSub.keys.p256dh,
					auth: jsonSub.keys.auth
				}
			})
		});

		if (!saveRes.ok) {
			const err = (await saveRes.json().catch(() => ({}))) as { error?: string };
			return { ok: false, error: err.error || 'Failed to save push subscription.' };
		}

		const saved = (await saveRes.json()) as { device: { deviceLabel: string } };
		writeSyncedPushEndpointMarker(jsonSub.endpoint);
		return { ok: true, deviceLabel: saved.device.deviceLabel };
	} catch (err) {
		const message =
			err instanceof Error && err.message
				? err.message
				: 'Could not register Web Push on this device.';
		return { ok: false, error: message };
	}
}

export async function unsubscribeCurrentDevice(): Promise<void> {
	clearSyncedPushEndpointMarker();
	if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
	try {
		const reg = await navigator.serviceWorker.getRegistration();
		if (!reg) return;
		const sub = await reg.pushManager.getSubscription();
		if (!sub) return;

		const endpoint = sub.endpoint;
		await sub.unsubscribe().catch(() => undefined);
		await fetch('/api/push/subscribe', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ endpoint })
		}).catch(() => undefined);
	} catch {
		// Ignore cleanup errors during sign-out
	}
}
