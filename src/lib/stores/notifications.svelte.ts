import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { playChime } from '#lib/client/chime.ts';
import {
	clearSyncedPushEndpointMarker,
	getPushPermissionStatus,
	isIosNeedsInstall,
	subscribeCurrentDevice,
	type PushDeviceSummary,
	type PushPermissionStatus
} from '#lib/client/push-manager.ts';
import type { NotificationLogDto } from '#lib/server/notifications/dispatcher.ts';
import type { BackgroundSchedulerStatus } from '#lib/server/notifications/scheduler.ts';
import type { PreferencesStore } from './preferences.svelte.ts';
import type { TasksStore } from './tasks.svelte.ts';

const TICK_INTERVAL_MS = 10_000;
const REMINDER_TICK_COOLDOWN_MS = 60_000;
const STREAM_RECONNECT_BASE_MS = 15_000;
const MAX_STREAM_RECONNECT_ATTEMPTS = 5;

export class NotificationsStore {
	logs = $state<NotificationLogDto[]>([]);
	unreadCount = $state(0);
	pushStatus = $state<PushPermissionStatus>('default');
	currentDeviceSynced = $state(false);
	syncingPush = $state(false);
	iosNeedsInstall = $state(false);
	devices = $state<PushDeviceSummary[]>([]);
	scheduler = $state<BackgroundSchedulerStatus | null>(null);
	popoverOpen = $state(false);
	testCountdown = $state(0);
	testStarting = $state(false);
	testDispatching = $state(false);
	isTesting = $derived(this.testStarting || this.testCountdown > 0 || this.testDispatching);

	private eventSource: EventSource | null = null;
	private streamReconnectTimerId: ReturnType<typeof setTimeout> | null = null;
	private streamFailureCount = 0;
	private testTimerId: ReturnType<typeof setTimeout> | null = null;
	private testRunToken = 0;
	private tickTimerId: ReturnType<typeof setInterval> | null = null;
	private visibilityListener: (() => void) | null = null;
	private stopped = true;
	private refreshLogsInFlight: Promise<void> | null = null;
	private refreshDevicesInFlight: Promise<void> | null = null;
	private enablePushInFlight: Promise<void> | null = null;
	private tickInFlight = false;
	private tickBackoffUntil = 0;
	private lastLogsRefreshAt = 0;
	private reminderTickCooldownUntil = new SvelteMap<string, number>();
	private seenToastIds = new SvelteSet<string>();
	private readonly prefs: PreferencesStore;
	private readonly tasks: TasksStore;

	constructor(options: { prefs: PreferencesStore; tasks: TasksStore }) {
		this.prefs = options.prefs;
		this.tasks = options.tasks;
	}

	private clearTestTimer(): void {
		if (this.testTimerId) {
			clearTimeout(this.testTimerId);
			this.testTimerId = null;
		}
	}

	private closeStream(): void {
		if (this.streamReconnectTimerId) {
			clearTimeout(this.streamReconnectTimerId);
			this.streamReconnectTimerId = null;
		}
		if (this.eventSource) {
			this.eventSource.close();
			this.eventSource = null;
		}
	}

	start(): void {
		if (typeof window === 'undefined') return;
		this.stopped = false;
		this.streamFailureCount = 0;
		this.refreshPushStatus();
		void this.refreshLogs();
		void this.refreshDevices().then(() => {
			if (!this.stopped && this.pushStatus === 'granted') {
				void this.syncGrantedDevice(this.devices.length === 0);
			}
		});
		this.connectStream();

		if (!this.visibilityListener && typeof document !== 'undefined') {
			this.visibilityListener = () => {
				if (this.stopped) return;
				if (document.visibilityState === 'hidden') {
					this.closeStream();
					return;
				}
				this.connectStream();
				if (Date.now() - this.lastLogsRefreshAt > 30_000) {
					void this.refreshLogs();
				}
			};
			document.addEventListener('visibilitychange', this.visibilityListener);
		}

		// Check intermittently for newly due reminders without hammering the server on stale local items
		if (!this.tickTimerId) {
			this.tickTimerId = setInterval(() => {
				if (
					this.stopped ||
					typeof document === 'undefined' ||
					document.visibilityState !== 'visible' ||
					!navigator.onLine
				) {
					return;
				}
				void this.maybeTriggerServerTick();
			}, TICK_INTERVAL_MS);
		}
	}

	stop(): void {
		this.stopped = true;
		this.testRunToken += 1;
		this.testStarting = false;
		this.testCountdown = 0;
		this.clearTestTimer();
		this.closeStream();
		if (this.tickTimerId) {
			clearInterval(this.tickTimerId);
			this.tickTimerId = null;
		}
		if (this.visibilityListener && typeof document !== 'undefined') {
			document.removeEventListener('visibilitychange', this.visibilityListener);
			this.visibilityListener = null;
		}
	}

	refreshPushStatus(): void {
		this.pushStatus = getPushPermissionStatus();
		this.iosNeedsInstall = isIosNeedsInstall();
	}

	async refreshLogs(): Promise<void> {
		if (this.refreshLogsInFlight) {
			await this.refreshLogsInFlight;
			return;
		}
		const run = (async () => {
			try {
				const res = await fetch('/api/notifications');
				if (res.status === 401) {
					this.stop();
					return;
				}
				if (!res.ok) return;
				this.lastLogsRefreshAt = Date.now();
				const data = (await res.json()) as {
					logs: NotificationLogDto[];
					unreadCount: number;
					scheduler?: BackgroundSchedulerStatus;
				};
				this.logs = data.logs;
				this.unreadCount = data.unreadCount;
				if (data.scheduler) {
					this.scheduler = data.scheduler;
				}
			} catch {
				// Ignore transient network errors
			} finally {
				this.refreshLogsInFlight = null;
			}
		})();
		this.refreshLogsInFlight = run;
		await run;
	}

	async refreshDevices(): Promise<void> {
		if (this.refreshDevicesInFlight) {
			await this.refreshDevicesInFlight;
			return;
		}
		const run = (async () => {
			try {
				const res = await fetch('/api/push/subscribe');
				if (res.status === 401) {
					this.stop();
					return;
				}
				if (!res.ok) return;
				const data = (await res.json()) as { devices: PushDeviceSummary[] };
				this.devices = data.devices;
			} catch {
				// Ignore
			} finally {
				this.refreshDevicesInFlight = null;
			}
		})();
		this.refreshDevicesInFlight = run;
		await run;
	}

	async syncGrantedDevice(forceSync = false): Promise<void> {
		if (this.stopped || this.pushStatus !== 'granted' || this.syncingPush) return;
		this.syncingPush = true;
		try {
			const res = await subscribeCurrentDevice({ interactive: false, forceSync });
			if (res.ok) {
				this.currentDeviceSynced = true;
				if (forceSync || this.devices.length === 0) {
					await this.refreshDevices();
				}
			} else {
				this.currentDeviceSynced = false;
			}
		} finally {
			this.syncingPush = false;
		}
	}

	async enablePush(): Promise<void> {
		if (this.enablePushInFlight) {
			await this.enablePushInFlight;
			return;
		}
		const run = (async () => {
			this.syncingPush = true;
			try {
				const res = await subscribeCurrentDevice({ interactive: true, forceSync: true });
				this.refreshPushStatus();
				if (res.ok) {
					this.currentDeviceSynced = true;
					await this.refreshDevices();
					this.tasks.pushToast({
						kind: 'info',
						message: `Web Push enabled for ${res.deviceLabel}`
					});
				} else {
					this.currentDeviceSynced = false;
					this.tasks.pushToast({ kind: 'error', message: res.error });
				}
			} finally {
				this.syncingPush = false;
				this.enablePushInFlight = null;
			}
		})();
		this.enablePushInFlight = run;
		await run;
	}

	async removeDevice(id: string): Promise<void> {
		const res = await fetch('/api/push/subscribe', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id })
		});
		if (res.ok) {
			clearSyncedPushEndpointMarker();
			this.devices = this.devices.filter((d) => d.id !== id);
			if (this.devices.length === 0) {
				this.currentDeviceSynced = false;
			}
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

	private markLocalRemindersProcessed(processedIds: string[]): void {
		if (processedIds.length === 0) return;
		const idSet = new SvelteSet(processedIds);
		let changed = false;
		const nextItems = this.tasks.items.map((task) => {
			if (!task.reminders.some((r) => r.status === 'pending' && idSet.has(r.id))) {
				return task;
			}
			changed = true;
			return {
				...task,
				reminders: task.reminders.map((r) =>
					r.status === 'pending' && idSet.has(r.id) ? { ...r, status: 'sent' as const } : r
				)
			};
		});
		if (changed) {
			this.tasks.replaceAll(nextItems);
		}
	}

	private async maybeTriggerServerTick(): Promise<void> {
		const now = Date.now();
		if (this.tickInFlight || now < this.tickBackoffUntil) return;

		const dueKeys: string[] = [];
		for (const task of this.tasks.items) {
			if (task.deletedAt !== null || task.status === 'completed') continue;
			for (const r of task.reminders) {
				if (r.status !== 'pending') continue;
				if (Date.parse(r.triggerAt) > now) continue;
				const key = `${r.id}:${r.triggerAt}`;
				const cooldownUntil = this.reminderTickCooldownUntil.get(key) ?? 0;
				if (now >= cooldownUntil) {
					dueKeys.push(key);
				}
			}
		}

		if (dueKeys.length === 0) return;
		for (const key of dueKeys) {
			this.reminderTickCooldownUntil.set(key, now + REMINDER_TICK_COOLDOWN_MS);
		}
		if (this.reminderTickCooldownUntil.size > 200) {
			for (const [k, expiresAt] of this.reminderTickCooldownUntil) {
				if (expiresAt <= now) this.reminderTickCooldownUntil.delete(k);
			}
		}
		await this.triggerServerTick();
	}

	async triggerServerTick(): Promise<void> {
		if (this.tickInFlight || this.stopped) return;
		this.tickInFlight = true;
		try {
			const res = await fetch('/api/notifications', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ action: 'tick' })
			});
			if (res.status === 401) {
				this.stop();
				return;
			}
			if (!res.ok) {
				this.tickBackoffUntil = Date.now() + REMINDER_TICK_COOLDOWN_MS;
				return;
			}
			const body = (await res.json().catch(() => ({}))) as { processedReminderIds?: string[] };
			if (Array.isArray(body.processedReminderIds) && body.processedReminderIds.length > 0) {
				this.markLocalRemindersProcessed(body.processedReminderIds);
			}
		} catch {
			this.tickBackoffUntil = Date.now() + REMINDER_TICK_COOLDOWN_MS;
		} finally {
			this.tickInFlight = false;
		}
	}

	async triggerTest5sAlert(): Promise<void> {
		if (this.testStarting || this.testCountdown > 0 || this.testDispatching) return;

		this.clearTestTimer();
		const runToken = ++this.testRunToken;
		this.testStarting = true;

		try {
			if (
				this.pushStatus === 'default' ||
				(this.pushStatus === 'granted' && (!this.currentDeviceSynced || this.devices.length === 0))
			) {
				await this.enablePush();
			}
		} finally {
			this.testStarting = false;
		}

		// Abort if stop() or another lifecycle reset happened while permission prompt was open
		if (runToken !== this.testRunToken) return;

		this.testCountdown = 5;
		this.tasks.pushToast({
			kind: 'info',
			message: 'Test alert scheduled in 5s (no task created)'
		});

		const scheduleNextStep = () => {
			if (runToken !== this.testRunToken || this.testCountdown <= 0) {
				this.testTimerId = null;
				return;
			}
			this.testTimerId = setTimeout(() => {
				if (runToken !== this.testRunToken) {
					this.testTimerId = null;
					return;
				}
				this.testCountdown = Math.max(0, this.testCountdown - 1);
				if (this.testCountdown <= 0) {
					this.testTimerId = null;
					void this.dispatchImmediateTestAlert();
					return;
				}
				scheduleNextStep();
			}, 1000);
		};

		scheduleNextStep();
	}

	private async dispatchImmediateTestAlert(): Promise<void> {
		if (this.testDispatching) return;
		this.testDispatching = true;
		try {
			const res = await fetch('/api/notifications/test', { method: 'POST' });
			if (res.status === 401) {
				this.stop();
				return;
			}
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
		} finally {
			this.testDispatching = false;
		}
	}

	private scheduleStreamReconnect(): void {
		if (this.stopped || this.streamReconnectTimerId) return;
		if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
		if (this.streamFailureCount >= MAX_STREAM_RECONNECT_ATTEMPTS) return;

		const delayMs = STREAM_RECONNECT_BASE_MS * Math.pow(2, this.streamFailureCount);
		this.streamFailureCount += 1;
		this.streamReconnectTimerId = setTimeout(() => {
			this.streamReconnectTimerId = null;
			this.connectStream();
		}, delayMs);
	}

	private connectStream(): void {
		if (
			typeof EventSource === 'undefined' ||
			this.eventSource ||
			this.stopped ||
			this.streamFailureCount >= MAX_STREAM_RECONNECT_ATTEMPTS ||
			(typeof document !== 'undefined' && document.visibilityState === 'hidden')
		) {
			return;
		}

		const es = new EventSource('/api/notifications/stream');
		this.eventSource = es;

		es.onopen = () => {
			this.streamFailureCount = 0;
		};

		es.addEventListener('reminder', (ev) => {
			this.streamFailureCount = 0;
			try {
				const log = JSON.parse((ev as MessageEvent<string>).data) as NotificationLogDto;
				this.handleIncomingLog(log);
			} catch {
				// Ignore malformed SSE frames
			}
		});

		es.onerror = () => {
			// Close native EventSource so browser does not auto-reconnect in an endless 3s loop on 401/429/timeout
			es.close();
			if (this.eventSource === es) {
				this.eventSource = null;
			}
			this.scheduleStreamReconnect();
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
