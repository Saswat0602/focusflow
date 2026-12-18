import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
	OfflineQueueCoordinator,
	applyOptimisticUpdateToTask,
	buildOptimisticTaskFromCreate,
	ensureActiveUserPartition,
	type OfflineConflictItem
} from '#lib/client/offline-queue.ts';
import { nowIso } from '#lib/domain/local-datetime.ts';
import type {
	CreateTaskInput,
	TaskDto,
	TaskHorizon,
	TaskStatus,
	UpdateTaskInput
} from '#lib/domain/task.ts';
import { bucketTasks, type TaskBuckets } from '#lib/domain/time-buckets.ts';
import type { ClockStore } from './clock.svelte.ts';
import type { PreferencesStore } from './preferences.svelte.ts';

export interface ToastItem {
	id: string;
	kind: 'info' | 'error' | 'alert';
	message: string;
	detail?: string;
	actionLabel?: string;
	onAction?: () => void | Promise<void>;
	secondaryLabel?: string;
	onSecondary?: () => void | Promise<void>;
}

export type ConflictState = OfflineConflictItem;

export class TasksStore {
	items = $state<TaskDto[]>([]);
	searchQuery = $state('');
	inspectorOpen = $state(false);
	inspectorTaskId = $state<string | null>(null);
	inspectorDefaultHorizon = $state<TaskHorizon>('today');
	inspectorDefaultDate = $state<string | null>(null);
	inspectorDefaultTitle = $state('');
	notifPopoverOpen = $state(false);
	toasts = $state<ToastItem[]>([]);
	conflicts = $state<OfflineConflictItem[]>([]);
	conflict = $derived<OfflineConflictItem | null>(this.conflicts[0] ?? null);
	syncStatus = $state<'idle' | 'syncing' | 'offline' | 'error'>('idle');
	isOnline = $state(typeof navigator !== 'undefined' ? navigator.onLine : true);
	pendingOfflineCount = $state(0);
	dbUnavailable = $state(false);

	private pendingTaskIds = new SvelteSet<string>();
	private readonly clock: ClockStore;
	private readonly prefs: PreferencesStore;
	private userId = '';
	private queue: OfflineQueueCoordinator | null = null;
	private flushInFlight: Promise<void> | null = null;
	private onlineListener: (() => void) | null = null;
	private offlineListener: (() => void) | null = null;

	// Re-evaluates buckets on minute boundaries or whenever the next future deadline arrives
	private bucketTickMs = $derived.by(() => {
		const now = this.clock.nowMs;
		const minuteSlot = Math.floor(now / 30_000) * 30_000;
		let soonestDue = Number.POSITIVE_INFINITY;
		for (const t of this.items) {
			if (t.deletedAt === null && t.status !== 'completed' && t.deadlineAt) {
				const ms = Date.parse(t.deadlineAt);
				if (ms > now - 30_000 && ms < soonestDue) soonestDue = ms;
			}
		}
		return now >= soonestDue ? now : minuteSlot;
	});

	buckets: TaskBuckets = $derived.by(() =>
		bucketTasks(this.items, this.bucketTickMs, this.prefs.timezone)
	);

	nextReminder = $derived.by(() => {
		const now = this.clock.nowMs;
		let best: { task: TaskDto; triggerAt: string; triggerMs: number } | null = null;
		for (const task of this.items) {
			if (task.deletedAt !== null || task.status === 'completed') continue;
			for (const rem of task.reminders) {
				if (rem.status !== 'pending') continue;
				const ms = Date.parse(rem.triggerAt);
				if (ms > now && (!best || ms < best.triggerMs)) {
					best = { task, triggerAt: rem.triggerAt, triggerMs: ms };
				}
			}
		}
		return best;
	});

	inspectedTask = $derived(
		this.inspectorTaskId ? (this.items.find((t) => t.id === this.inspectorTaskId) ?? null) : null
	);

	constructor(options: {
		initialTasks: TaskDto[];
		dbUnavailable?: boolean;
		userId?: string;
		clock: ClockStore;
		prefs: PreferencesStore;
	}) {
		this.items = options.initialTasks;
		this.dbUnavailable = Boolean(options.dbUnavailable);
		this.userId = options.userId ?? options.initialTasks[0]?.userId ?? '';
		this.clock = options.clock;
		this.prefs = options.prefs;
	}

	async startOfflineSync(userId: string): Promise<void> {
		if (!userId || typeof window === 'undefined') return;
		this.userId = userId;
		await ensureActiveUserPartition(userId);

		this.queue = new OfflineQueueCoordinator({ userId });
		this.isOnline = navigator.onLine;
		if (!this.isOnline) this.syncStatus = 'offline';

		if (!this.onlineListener) {
			this.onlineListener = () => {
				this.isOnline = true;
				void this.flushOfflineQueue();
			};
			window.addEventListener('online', this.onlineListener);
		}
		if (!this.offlineListener) {
			this.offlineListener = () => {
				this.isOnline = false;
				this.syncStatus = 'offline';
			};
			window.addEventListener('offline', this.offlineListener);
		}

		await this.applyServerTasks(this.items, this.dbUnavailable);
		if (this.isOnline && this.pendingOfflineCount > 0) {
			void this.flushOfflineQueue();
		}
	}

	stopOfflineSync(): void {
		if (typeof window === 'undefined') return;
		if (this.onlineListener) {
			window.removeEventListener('online', this.onlineListener);
			this.onlineListener = null;
		}
		if (this.offlineListener) {
			window.removeEventListener('offline', this.offlineListener);
			this.offlineListener = null;
		}
	}

	replaceAll(tasks: TaskDto[]): void {
		this.items = tasks;
	}

	async applyServerTasks(serverTasks: TaskDto[], dbUnavailable: boolean): Promise<void> {
		this.dbUnavailable = dbUnavailable;
		if (!this.queue) {
			if (!dbUnavailable) this.items = serverTasks;
			return;
		}

		const pending = await this.queue.listPendingMutations();
		this.pendingOfflineCount = pending.length;

		if (dbUnavailable) {
			const cached = await this.queue.loadCachedTasks();
			if (cached.length > 0) {
				this.items = await this.queue.mergeServerSnapshotWithQueue(cached);
			}
			return;
		}

		const merged = await this.queue.mergeServerSnapshotWithQueue(serverTasks);
		this.items = merged;
		await this.queue.saveCachedTasks(merged);
	}

	openInspector(
		taskId: string | null = null,
		defaultHorizon: TaskHorizon = 'today',
		defaultDate: string | null = null,
		defaultTitle = ''
	): void {
		this.inspectorTaskId = taskId;
		this.inspectorDefaultHorizon = defaultHorizon;
		this.inspectorDefaultDate = defaultDate;
		this.inspectorDefaultTitle = defaultTitle;
		this.inspectorOpen = true;
	}

	closeInspector(): void {
		this.inspectorOpen = false;
	}

	pushToast(toast: Omit<ToastItem, 'id'>, ttlMs = 4500): string {
		const id = crypto.randomUUID();
		this.toasts = [{ ...toast, id }, ...this.toasts].slice(0, 4);
		if (ttlMs > 0 && typeof window !== 'undefined') {
			setTimeout(() => {
				this.dismissToast(id);
			}, ttlMs);
		}
		return id;
	}

	dismissToast(id: string): void {
		this.toasts = this.toasts.filter((t) => t.id !== id);
	}

	private upsertLocalTask(task: TaskDto): void {
		const idx = this.items.findIndex((t) => t.id === task.id);
		if (idx >= 0) {
			this.items = this.items.map((t) => (t.id === task.id ? task : t));
		} else {
			this.items = [task, ...this.items];
		}
	}

	private persistLocalCache(): void {
		if (!this.queue) return;
		void this.queue.saveCachedTasks(this.items);
	}

	private async queueCreateOffline(payload: CreateTaskInput): Promise<TaskDto> {
		const optimistic = buildOptimisticTaskFromCreate(
			this.userId || 'offline-user',
			payload,
			payload.clientTimestamp ?? nowIso()
		);
		this.upsertLocalTask(optimistic);
		if (this.queue) {
			await this.queue.enqueueCreate(payload);
			const remaining = await this.queue.listPendingMutations();
			this.pendingOfflineCount = remaining.length;
			await this.queue.saveCachedTasks(this.items);
		}
		this.syncStatus = 'offline';
		this.pushToast({ kind: 'info', message: 'Saved offline — will sync when online' });
		return optimistic;
	}

	private async queueUpdateOffline(
		taskId: string,
		current: TaskDto,
		patch: UpdateTaskInput,
		expectedVersion: number,
		mutationId: string,
		clientTs: string
	): Promise<TaskDto> {
		const fullPatch: UpdateTaskInput = {
			...patch,
			expectedVersion,
			mutationId,
			clientTimestamp: clientTs
		};
		const optimistic = applyOptimisticUpdateToTask(current, fullPatch, clientTs);
		this.upsertLocalTask(optimistic);
		if (this.queue) {
			await this.queue.enqueueUpdate(taskId, fullPatch);
			const remaining = await this.queue.listPendingMutations();
			this.pendingOfflineCount = remaining.length;
			await this.queue.saveCachedTasks(this.items);
		}
		this.syncStatus = 'offline';
		return optimistic;
	}

	async createTask(input: CreateTaskInput): Promise<TaskDto | null> {
		const clientId = input.id ?? crypto.randomUUID();
		const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
		const clientTs = input.clientTimestamp ?? nowIso();
		const payload: CreateTaskInput = {
			...input,
			id: clientId,
			idempotencyKey,
			clientTimestamp: clientTs
		};

		if (!this.isOnline && this.queue) {
			return await this.queueCreateOffline(payload);
		}

		const optimistic = buildOptimisticTaskFromCreate(
			this.userId || 'local-user',
			payload,
			clientTs
		);
		this.upsertLocalTask(optimistic);
		this.syncStatus = 'syncing';

		try {
			const res = await fetch('/api/tasks', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});

			if (res.status >= 500 && this.queue) {
				return await this.queueCreateOffline(payload);
			}

			if (!res.ok) {
				this.items = this.items.filter((t) => t.id !== optimistic.id);
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				this.syncStatus = 'error';
				this.pushToast({ kind: 'error', message: err.error || 'Could not create task' });
				return null;
			}

			const data = (await res.json()) as { task: TaskDto };
			this.upsertLocalTask(data.task);
			this.syncStatus = 'idle';
			this.persistLocalCache();
			return data.task;
		} catch {
			if (this.queue) {
				return await this.queueCreateOffline(payload);
			}
			this.items = this.items.filter((t) => t.id !== optimistic.id);
			this.syncStatus = 'error';
			this.pushToast({ kind: 'error', message: 'Network error while saving task.' });
			return null;
		}
	}

	async updateTask(
		taskId: string,
		patch: UpdateTaskInput,
		options: { silent?: boolean } = {}
	): Promise<TaskDto | null> {
		if (this.pendingTaskIds.has(taskId)) return null;
		const current = this.items.find((t) => t.id === taskId) ?? null;
		if (!current) return null;

		const expectedVersion = patch.expectedVersion ?? current.version;
		const mutationId = patch.mutationId ?? crypto.randomUUID();
		const clientTs = patch.clientTimestamp ?? nowIso();

		if (!this.isOnline && this.queue) {
			return await this.queueUpdateOffline(
				taskId,
				current,
				patch,
				expectedVersion,
				mutationId,
				clientTs
			);
		}

		const fullPatch: UpdateTaskInput = {
			...patch,
			expectedVersion,
			mutationId,
			clientTimestamp: clientTs
		};
		const optimistic = applyOptimisticUpdateToTask(current, fullPatch, clientTs);

		this.pendingTaskIds.add(taskId);
		this.upsertLocalTask(optimistic);
		this.syncStatus = 'syncing';

		try {
			const res = await fetch(`/api/tasks/${taskId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(fullPatch)
			});

			if (res.status === 409) {
				this.upsertLocalTask(current);
				const body = (await res.json()) as { latest: TaskDto };
				this.addConflict({
					taskId,
					mutationId,
					localPatch: patch,
					serverTask: body.latest,
					reason: 'Updated on another device',
					fromQueue: false
				});
				this.syncStatus = 'error';
				return null;
			}

			if (res.status >= 500 && this.queue) {
				return await this.queueUpdateOffline(
					taskId,
					current,
					patch,
					expectedVersion,
					mutationId,
					clientTs
				);
			}

			if (!res.ok) {
				this.upsertLocalTask(current);
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				this.syncStatus = 'error';
				if (!options.silent) {
					this.pushToast({ kind: 'error', message: err.error || 'Could not update task' });
				}
				return null;
			}

			const body = (await res.json()) as { task: TaskDto; spawnedNextTask: TaskDto | null };
			this.upsertLocalTask(body.task);
			if (body.spawnedNextTask) {
				this.upsertLocalTask(body.spawnedNextTask);
				const nextDate = body.spawnedNextTask.deadlineAt ?? body.spawnedNextTask.scheduledAt;
				const dateLabel = nextDate
					? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
							Date.parse(nextDate)
						)
					: '';
				this.pushToast({
					kind: 'info',
					message: `Next recurring task scheduled${dateLabel ? ` for ${dateLabel}` : ''}`
				});
			}

			this.syncStatus = 'idle';
			this.persistLocalCache();
			return body.task;
		} catch {
			if (this.queue) {
				return await this.queueUpdateOffline(
					taskId,
					current,
					patch,
					expectedVersion,
					mutationId,
					clientTs
				);
			}
			this.upsertLocalTask(current);
			this.syncStatus = 'error';
			if (!options.silent) {
				this.pushToast({ kind: 'error', message: 'Network error while updating task' });
			}
			return null;
		} finally {
			this.pendingTaskIds.delete(taskId);
		}
	}

	async transitionStatus(taskId: string, nextStatus: TaskStatus): Promise<void> {
		await this.updateTask(taskId, { status: nextStatus });
	}

	async snoozeTask(taskId: string, minutes: number): Promise<void> {
		const updated = await this.updateTask(taskId, { snoozeMinutes: minutes });
		if (updated) {
			this.pushToast({ kind: 'info', message: `Snoozed for ${minutes} minutes` });
		}
	}

	async deleteTask(taskId: string): Promise<void> {
		const target = this.items.find((t) => t.id === taskId);
		if (!target) return;

		this.items = this.items.filter((t) => t.id !== taskId);
		if (this.inspectorTaskId === taskId) {
			this.closeInspector();
		}

		const mutationId = crypto.randomUUID();

		if (!this.isOnline && this.queue) {
			await this.queue.enqueueDelete(taskId, mutationId);
			const remaining = await this.queue.listPendingMutations();
			this.pendingOfflineCount = remaining.length;
			await this.queue.saveCachedTasks(this.items);
			this.syncStatus = 'offline';
			this.pushToast({ kind: 'info', message: 'Deleted offline — will sync when online' });
			return;
		}

		try {
			const res = await fetch(`/api/tasks/${taskId}?mutationId=${encodeURIComponent(mutationId)}`, {
				method: 'DELETE'
			});

			if (!res.ok) {
				this.items = [target, ...this.items];
				this.pushToast({ kind: 'error', message: 'Failed to delete task' });
				return;
			}

			this.persistLocalCache();
			this.pushToast(
				{
					kind: 'info',
					message: 'Task deleted',
					actionLabel: 'Undo',
					onAction: async () => {
						await this.restoreTask(taskId);
					}
				},
				6000
			);
		} catch {
			if (this.queue) {
				await this.queue.enqueueDelete(taskId, mutationId);
				const remaining = await this.queue.listPendingMutations();
				this.pendingOfflineCount = remaining.length;
				await this.queue.saveCachedTasks(this.items);
				this.syncStatus = 'offline';
				return;
			}
			this.items = [target, ...this.items];
			this.pushToast({ kind: 'error', message: 'Network error while deleting task' });
		}
	}

	async restoreTask(taskId: string): Promise<void> {
		try {
			const res = await fetch(`/api/tasks/${taskId}/restore`, { method: 'POST' });
			if (!res.ok) {
				this.pushToast({ kind: 'error', message: 'Could not restore task' });
				return;
			}
			const body = (await res.json()) as { task: TaskDto };
			this.items = [body.task, ...this.items.filter((t) => t.id !== taskId)];
			this.persistLocalCache();
		} catch {
			this.pushToast({ kind: 'error', message: 'Network error while restoring task' });
		}
	}

	async flushOfflineQueue(): Promise<void> {
		if (!this.queue) return;
		if (this.flushInFlight) {
			await this.flushInFlight;
			return;
		}

		const run = this.executeFlush();
		this.flushInFlight = run;
		try {
			await run;
		} finally {
			this.flushInFlight = null;
		}
	}

	private async executeFlush(): Promise<void> {
		if (!this.queue) return;
		const pendingBefore = await this.queue.listPendingMutations();
		if (pendingBefore.length === 0) {
			this.pendingOfflineCount = 0;
			if (this.conflicts.length === 0 && this.isOnline) {
				this.syncStatus = 'idle';
			}
			return;
		}

		this.syncStatus = 'syncing';
		const res = await this.queue.flush();
		this.pendingOfflineCount = res.remainingCount;

		if (
			res.updatedTasks.length > 0 ||
			res.spawnedTasks.length > 0 ||
			res.deletedTaskIds.length > 0
		) {
			const deletedSet = new SvelteSet(res.deletedTaskIds);
			const updatedMap = new SvelteMap<string, TaskDto>(res.updatedTasks.map((t) => [t.id, t]));
			const nextItems: TaskDto[] = [];
			for (const item of this.items) {
				if (deletedSet.has(item.id)) continue;
				nextItems.push(updatedMap.get(item.id) ?? item);
				updatedMap.delete(item.id);
			}
			for (const extra of updatedMap.values()) nextItems.unshift(extra);
			for (const spawned of res.spawnedTasks) {
				if (!nextItems.some((t) => t.id === spawned.id)) nextItems.unshift(spawned);
			}
			this.items = nextItems;
			await this.queue.saveCachedTasks(nextItems);
		}

		for (const item of res.conflicts) {
			this.addConflict(item);
		}

		if (res.unauthorized) {
			this.syncStatus = 'error';
			this.pushToast({
				kind: 'error',
				message: 'Session expired. Sign in again to sync pending offline edits.'
			});
			return;
		}

		if (res.aborted) {
			this.syncStatus = this.isOnline ? 'error' : 'offline';
			return;
		}

		this.syncStatus = this.conflicts.length > 0 ? 'error' : 'idle';
		if (res.syncedCount > 0) {
			this.pushToast({
				kind: 'info',
				message: `Synced ${res.syncedCount} offline change${res.syncedCount === 1 ? '' : 's'}`
			});
		}
	}

	private addConflict(item: OfflineConflictItem): void {
		const idx = this.conflicts.findIndex((c) => c.taskId === item.taskId);
		if (idx >= 0) {
			this.conflicts = this.conflicts.map((c) => (c.taskId === item.taskId ? item : c));
		} else {
			this.conflicts = [...this.conflicts, item];
		}
	}

	async resolveConflictAcceptServer(taskId?: string): Promise<void> {
		const target = taskId ? this.conflicts.find((c) => c.taskId === taskId) : this.conflicts[0];
		if (!target) return;

		if (target.fromQueue && this.queue) {
			await this.queue.acceptServerForTask(target.taskId);
			const remaining = await this.queue.listPendingMutations();
			this.pendingOfflineCount = remaining.length;
		}

		this.upsertLocalTask(target.serverTask);
		this.conflicts = this.conflicts.filter((c) => c.taskId !== target.taskId);
		this.persistLocalCache();
		this.syncStatus = this.conflicts.length > 0 ? 'error' : this.isOnline ? 'idle' : 'offline';
	}

	async resolveConflictKeepMine(taskId?: string): Promise<void> {
		const target = taskId ? this.conflicts.find((c) => c.taskId === taskId) : this.conflicts[0];
		if (!target) return;

		this.conflicts = this.conflicts.filter((c) => c.taskId !== target.taskId);

		if (target.fromQueue && this.queue) {
			await this.queue.rebaseTaskForKeepMine(target.taskId, target.serverTask.version);
			await this.flushOfflineQueue();
			return;
		}

		await this.updateTask(target.taskId, {
			...target.localPatch,
			expectedVersion: target.serverTask.version,
			mutationId: crypto.randomUUID()
		});
	}
}
