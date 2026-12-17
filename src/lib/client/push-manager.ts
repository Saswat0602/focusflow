export type PushPermissionStatus = 'unsupported' | 'default' | 'granted' | 'denied';

export const INSTALL_DISMISS_STORAGE_KEY = 'focusflow_pwa_install_dismissed_at';

export interface PushDeviceSummary {
	id: string;
	deviceLabel: string;
	lastSuccessAt: string | null;
	updatedAt: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replaceAll('-', '+').replaceAll('_', '/');
	const rawData = window.atob(base64);
	const buffer = new ArrayBuffer(rawData.length);
	const output = new Uint8Array(buffer);
	for (let i = 0; i < rawData.length; i += 1) {
		output[i] = rawData.charCodeAt(i);
	}
	return output;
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

export async function subscribeCurrentDevice(): Promise<
	{ ok: true; deviceLabel: string } | { ok: false; error: string }
> {
	if (getPushPermissionStatus() === 'unsupported') {
		return { ok: false, error: 'Web Push is not supported in this browser.' };
	}

	const permission = await Notification.requestPermission();
	if (permission !== 'granted') {
		return { ok: false, error: 'Browser notification permission was not granted.' };
	}

	const keyRes = await fetch('/api/push/subscribe');
	if (!keyRes.ok) {
		return { ok: false, error: 'Failed to load Web Push configuration.' };
	}
	const { publicKey } = (await keyRes.json()) as { publicKey: string };
	if (!publicKey) {
		return { ok: false, error: 'Server VAPID public key is not configured.' };
	}

	const registration = await navigator.serviceWorker.ready;
	let subscription = await registration.pushManager.getSubscription();
	if (!subscription) {
		subscription = await registration.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(publicKey)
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
	return { ok: true, deviceLabel: saved.device.deviceLabel };
}

export async function unsubscribeCurrentDevice(): Promise<void> {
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
