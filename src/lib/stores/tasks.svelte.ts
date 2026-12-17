import { SvelteSet } from 'svelte/reactivity';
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

export interface ConflictState {
	taskId: string;
	localPatch: UpdateTaskInput;
	serverTask: TaskDto;
}

export class TasksStore {
	items = $state<TaskDto[]>([]);
	searchQuery = $state('');
	inspectorOpen = $state(false);
	inspectorTaskId = $state<string | null>(null);
	inspectorDefaultHorizon = $state<TaskHorizon>('today');
	inspectorDefaultDate = $state<string | null>(null);
	notifPopoverOpen = $state(false);
	toasts = $state<ToastItem[]>([]);
	conflict = $state<ConflictState | null>(null);
	syncStatus = $state<'idle' | 'syncing' | 'offline' | 'error'>('idle');
	dbUnavailable = $state(false);

	private pendingTaskIds = new SvelteSet<string>();
	private readonly clock: ClockStore;
	private readonly prefs: PreferencesStore;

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
		clock: ClockStore;
		prefs: PreferencesStore;
	}) {
		this.items = options.initialTasks;
		this.dbUnavailable = Boolean(options.dbUnavailable);
		this.clock = options.clock;
		this.prefs = options.prefs;
	}

	replaceAll(tasks: TaskDto[]): void {
		this.items = tasks;
	}

	openInspector(
		taskId: string | null = null,
		defaultHorizon: TaskHorizon = 'today',
		defaultDate: string | null = null
	): void {
		this.inspectorTaskId = taskId;
		this.inspectorDefaultHorizon = defaultHorizon;
		this.inspectorDefaultDate = defaultDate;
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

	async createTask(input: CreateTaskInput): Promise<TaskDto | null> {
		const clientId = input.id ?? crypto.randomUUID();
		const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
		const payload: CreateTaskInput = {
			...input,
			id: clientId,
			idempotencyKey,
			clientTimestamp: nowIso()
		};

		this.syncStatus = 'syncing';
		try {
			const res = await fetch('/api/tasks', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(payload)
			});

			if (!res.ok) {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				this.syncStatus = 'error';
				this.pushToast({
					kind: 'error',
					message: err.error || 'Could not create task'
				});
				return null;
			}

			const data = (await res.json()) as { task: TaskDto };
			const existingIdx = this.items.findIndex((t) => t.id === data.task.id);
			if (existingIdx >= 0) {
				this.items[existingIdx] = data.task;
			} else {
				this.items = [data.task, ...this.items];
			}
			this.syncStatus = 'idle';
			return data.task;
		} catch {
			this.syncStatus = 'error';
			this.pushToast({
				kind: 'error',
				message: 'Network error while saving task. Please retry.'
			});
			return null;
		}
	}

	async updateTask(
		taskId: string,
		patch: UpdateTaskInput,
		options: { silent?: boolean } = {}
	): Promise<TaskDto | null> {
		if (this.pendingTaskIds.has(taskId)) return null;
		const idx = this.items.findIndex((t) => t.id === taskId);
		const current = idx >= 0 ? this.items[idx] : null;
		if (!current) return null;

		const expectedVersion = patch.expectedVersion ?? current.version;
		const mutationId = patch.mutationId ?? crypto.randomUUID();

		this.pendingTaskIds.add(taskId);
		this.syncStatus = 'syncing';

		try {
			const res = await fetch(`/api/tasks/${taskId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					...patch,
					expectedVersion,
					mutationId,
					clientTimestamp: patch.clientTimestamp ?? nowIso()
				})
			});

			if (res.status === 409) {
				const body = (await res.json()) as { latest: TaskDto };
				this.conflict = { taskId, localPatch: patch, serverTask: body.latest };
				this.syncStatus = 'error';
				return null;
			}

			if (!res.ok) {
				const err = (await res.json().catch(() => ({}))) as { error?: string };
				this.syncStatus = 'error';
				if (!options.silent) {
					this.pushToast({ kind: 'error', message: err.error || 'Could not update task' });
				}
				return null;
			}

			const body = (await res.json()) as { task: TaskDto; spawnedNextTask: TaskDto | null };
			this.items = this.items.map((t) => (t.id === taskId ? body.task : t));
			if (body.spawnedNextTask) {
				this.items = [body.spawnedNextTask, ...this.items];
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
			return body.task;
		} catch {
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

		try {
			const mutationId = crypto.randomUUID();
			const res = await fetch(`/api/tasks/${taskId}?mutationId=${encodeURIComponent(mutationId)}`, {
				method: 'DELETE'
			});

			if (!res.ok) {
				this.items = [target, ...this.items];
				this.pushToast({ kind: 'error', message: 'Failed to delete task' });
				return;
			}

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
		} catch {
			this.pushToast({ kind: 'error', message: 'Network error while restoring task' });
		}
	}

	resolveConflictAcceptServer(): void {
		if (!this.conflict) return;
		const server = this.conflict.serverTask;
		this.items = this.items.map((t) => (t.id === server.id ? server : t));
		this.conflict = null;
		this.syncStatus = 'idle';
	}

	async resolveConflictKeepMine(): Promise<void> {
		if (!this.conflict) return;
		const { taskId, localPatch, serverTask } = this.conflict;
		this.conflict = null;
		await this.updateTask(taskId, {
			...localPatch,
			expectedVersion: serverTask.version,
			mutationId: crypto.randomUUID()
		});
	}
}
