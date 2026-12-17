import { SvelteSet } from 'svelte/reactivity';
import { playChime } from '#lib/client/chime.ts';
import {
	getPushPermissionStatus,
	isIosNeedsInstall,
	subscribeCurrentDevice,
	type PushDeviceSummary,
	type PushPermissionStatus
} from '#lib/client/push-manager.ts';
import type { NotificationLogDto } from '#lib/server/notifications/dispatcher.ts';
import type { PreferencesStore } from './preferences.svelte.ts';
import type { TasksStore } from './tasks.svelte.ts';

export class NotificationsStore {
	logs = $state<NotificationLogDto[]>([]);
	unreadCount = $state(0);
	pushStatus = $state<PushPermissionStatus>('default');
	iosNeedsInstall = $state(false);
	devices = $state<PushDeviceSummary[]>([]);
	popoverOpen = $state(false);
	testCountdown = $state(0);

	private eventSource: EventSource | null = null;
	private testTimerId: ReturnType<typeof setInterval> | null = null;
	private tickTimerId: ReturnType<typeof setInterval> | null = null;
	private seenToastIds = new SvelteSet<string>();
	private readonly prefs: PreferencesStore;
	private readonly tasks: TasksStore;

	constructor(options: { prefs: PreferencesStore; tasks: TasksStore }) {
		this.prefs = options.prefs;
		this.tasks = options.tasks;
	}

	start(): void {
		if (typeof window === 'undefined') return;
		this.refreshPushStatus();
		void this.refreshLogs();
		void this.refreshDevices();
		this.connectStream();

		// Trigger user-scoped dispatch tick while tab is open so reminders fire right on time
		if (!this.tickTimerId) {
			this.tickTimerId = setInterval(() => {
				if (document.visibilityState !== 'visible' || !navigator.onLine) return;
				const now = Date.now();
				const hasDue = this.tasks.items.some(
					(t) =>
						t.deletedAt === null &&
						t.status !== 'completed' &&
						t.reminders.some((r) => r.status === 'pending' && Date.parse(r.triggerAt) <= now)
				);
				if (hasDue) {
					void this.triggerServerTick();
				}
			}, 4000);
		}
	}

	stop(): void {
		if (this.eventSource) {
			this.eventSource.close();
			this.eventSource = null;
		}
		if (this.testTimerId) {
			clearInterval(this.testTimerId);
			this.testTimerId = null;
		}
		if (this.tickTimerId) {
			clearInterval(this.tickTimerId);
			this.tickTimerId = null;
		}
	}

	refreshPushStatus(): void {
		this.pushStatus = getPushPermissionStatus();
		this.iosNeedsInstall = isIosNeedsInstall();
	}

	async refreshLogs(): Promise<void> {
		try {
			const res = await fetch('/api/notifications');
			if (!res.ok) return;
			const data = (await res.json()) as { logs: NotificationLogDto[]; unreadCount: number };
			this.logs = data.logs;
			this.unreadCount = data.unreadCount;
		} catch {
			// Ignore transient network errors
		}
	}

	async refreshDevices(): Promise<void> {
		try {
			const res = await fetch('/api/push/subscribe');
			if (!res.ok) return;
			const data = (await res.json()) as { devices: PushDeviceSummary[] };
			this.devices = data.devices;
		} catch {
			// Ignore
		}
	}

	async enablePush(): Promise<void> {
		const res = await subscribeCurrentDevice();
		this.refreshPushStatus();
		if (res.ok) {
			await this.refreshDevices();
			this.tasks.pushToast({
				kind: 'info',
				message: `Web Push enabled for ${res.deviceLabel}`
			});
		} else {
			this.tasks.pushToast({ kind: 'error', message: res.error });
		}
	}

	async removeDevice(id: string): Promise<void> {
		const res = await fetch('/api/push/subscribe', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
		if (res.ok) {
			this.devices = this.devices.filter((d) => d.id !== id);
		}
	}

	async markAllRead(): Promise<void> {
		if (this.unreadCount > 0) {
			this.unreadCount = 0;
			await fetch('/api/notifications', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'mark-read' })
			}).catch(() => undefined);
		}
		await this.refreshLogs();
	}

	async openPopover(): Promise<void> {
		this.popoverOpen = true;
		this.refreshPushStatus();
		await this.markAllRead();
	}

	closePopover(): void {
		this.popoverOpen = false;
	}

	async clearLogs(): Promise<void> {
		this.logs = [];
		this.unreadCount = 0;
		await fetch('/api/notifications', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'clear' })
		}).catch(() => undefined);
	}

	async triggerServerTick(): Promise<void> {
		await fetch('/api/notifications', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action: 'tick' })
		}).catch(() => undefined);
	}

	async triggerTest5sAlert(): Promise<void> {
		if (this.testCountdown > 0) return;

		if (this.pushStatus === 'default') {
			await this.enablePush();
		}

		this.testCountdown = 5;
		this.tasks.pushToast({
			kind: 'info',
			message: 'Test alert scheduled in 5s (no task created)'
		});

		this.testTimerId = setInterval(() => {
			this.testCountdown -= 1;
			if (this.testCountdown <= 0) {
				if (this.testTimerId) clearInterval(this.testTimerId);
				this.testTimerId = null;
				void this.dispatchImmediateTestAlert();
			}
		}, 1000);
	}

	private async dispatchImmediateTestAlert(): Promise<void> {
		try {
			const res = await fetch('/api/notifications/test', { method: 'POST' });
			if (!res.ok) {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				this.tasks.pushToast({
					kind: 'error',
					message: err.error || 'Could not send test alert'
				});
				return;
			}
			const body = (await res.json()) as { log?: NotificationLogDto };
			if (body.log) {
				this.handleIncomingLog(body.log);
			}
		} catch {
			this.tasks.pushToast({
				kind: 'error',
				message: 'Network error while sending test alert'
			});
		}
	}

	private connectStream(): void {
		if (typeof EventSource === 'undefined' || this.eventSource) return;

		const es = new EventSource('/api/notifications/stream');
		this.eventSource = es;

		es.addEventListener('reminder', (ev) => {
			try {
				const log = JSON.parse((ev as MessageEvent<string>).data) as NotificationLogDto;
				this.handleIncomingLog(log);
			} catch {
				// Ignore malformed SSE frames
			}
		});

		es.onerror = () => {
			// If session expired, EventSource fails cleanly; reload logs on recovery
		};
	}

	handleIncomingLog(log: NotificationLogDto): void {
		if (!this.logs.some((existing) => existing.id === log.id)) {
			this.logs = [log, ...this.logs].slice(0, 30);
			if (!this.popoverOpen) {
				this.unreadCount += 1;
			}
		}

		if (this.seenToastIds.has(log.id)) return;
		this.seenToastIds.add(log.id);
		if (this.seenToastIds.size > 100) {
			const oldest = this.seenToastIds.values().next().value;
			if (oldest) this.seenToastIds.delete(oldest);
		}

		if (this.prefs.soundEnabled) {
			playChime();
		}

		const channels: string[] = [];
		if (log.webPushStatus === 'sent') channels.push('Web Push Sent');
		if (log.emailStatus === 'sent') channels.push('Email Dispatched');
		const detail =
			channels.length > 0
				? `${channels.join(' · ')}${log.recipientEmail ? ` (${log.recipientEmail})` : ''}`
				: log.errorSummary || 'Reminder triggered';

		const isTestAlert = log.taskId === 'test-alert';
		this.tasks.pushToast(
			isTestAlert
				? {
						kind: 'alert',
						message: log.taskTitle,
						detail
					}
				: {
						kind: 'alert',
						message: log.taskTitle,
						detail,
						actionLabel: 'Mark Done',
						onAction: async () => {
							await this.tasks.transitionStatus(log.taskId, 'completed');
						},
						secondaryLabel: 'Snooze 10m',
						onSecondary: async () => {
							await this.tasks.snoozeTask(log.taskId, 10);
						}
					},
			10_000
		);
	}
}
