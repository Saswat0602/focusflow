import {
	applyTaskStatusTransition,
	type CreateTaskInput,
	type TaskDto,
	type UpdateTaskInput
} from '#lib/domain/task.ts';

const browser = typeof window !== 'undefined' && typeof localStorage !== 'undefined';

export const ACTIVE_USER_STORAGE_KEY = 'focusflow_active_user_id';
export const IDB_REGISTRY_STORAGE_KEY = 'focusflow_idb_registry';
const DB_NAME_PREFIX = 'focusflow_offline_';
const DB_VERSION = 1;
const STORE_TASKS = 'tasks';
const STORE_MUTATIONS = 'mutations';

export type OfflineMutationKind = 'create' | 'update' | 'delete' | 'restore';

export interface OfflineMutation {
	mutationId: string;
	seq: number;
	taskId: string;
	kind: OfflineMutationKind;
	createdAtMs: number;
	expectedVersion?: number;
	createPayload?: CreateTaskInput;
	updatePatch?: UpdateTaskInput;
}

export interface OfflineConflictItem {
	taskId: string;
	mutationId: string;
	localPatch: UpdateTaskInput;
	serverTask: TaskDto;
	reason: string;
	fromQueue: boolean;
}

export interface FlushResult {
	syncedCount: number;
	remainingCount: number;
	updatedTasks: TaskDto[];
	spawnedTasks: TaskDto[];
	deletedTaskIds: string[];
	conflicts: OfflineConflictItem[];
	aborted: boolean;
	unauthorized: boolean;
}

export interface OfflineQueueBackend {
	loadTasks(): Promise<TaskDto[]>;
	saveTasks(tasks: TaskDto[]): Promise<void>;
	loadMutations(): Promise<OfflineMutation[]>;
	putMutation(mutation: OfflineMutation): Promise<void>;
	replaceTaskMutations(taskId: string, replacements: OfflineMutation[]): Promise<void>;
	deleteMutation(mutationId: string): Promise<void>;
	clearAll(): Promise<void>;
}

const openDatabases = new Map<string, IDBDatabase>();
const fallbackLocks = new Map<string, Promise<unknown>>();

export function getUserOfflineDbName(userId: string): string {
	return `${DB_NAME_PREFIX}${encodeURIComponent(userId)}`;
}

function recordDbInRegistry(dbName: string): void {
	if (!browser) return;
	try {
		const raw = localStorage.getItem(IDB_REGISTRY_STORAGE_KEY);
		const parsed = raw ? (JSON.parse(raw) as unknown) : [];
		const list = Array.isArray(parsed)
			? parsed.filter((v): v is string => typeof v === 'string')
			: [];
		if (!list.includes(dbName)) {
			list.push(dbName);
			localStorage.setItem(IDB_REGISTRY_STORAGE_KEY, JSON.stringify(list));
		}
	} catch {
		// Ignore storage access errors in restricted contexts
	}
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(new Error(request.error?.message || 'IndexedDB request failed'));
	});
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(new Error(tx.error?.message || 'IndexedDB transaction failed'));
		tx.onabort = () => reject(new Error(tx.error?.message || 'IndexedDB transaction aborted'));
	});
}

async function openUserDatabase(userId: string): Promise<IDBDatabase> {
	const dbName = getUserOfflineDbName(userId);
	const cached = openDatabases.get(dbName);
	if (cached) return cached;

	recordDbInRegistry(dbName);

	return await new Promise((resolve, reject) => {
		const req = indexedDB.open(dbName, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE_TASKS)) {
				db.createObjectStore(STORE_TASKS, { keyPath: 'id' });
			}
			if (!db.objectStoreNames.contains(STORE_MUTATIONS)) {
				db.createObjectStore(STORE_MUTATIONS, { keyPath: 'mutationId' });
			}
		};
		req.onsuccess = () => {
			const db = req.result;
			db.onversionchange = () => {
				db.close();
				openDatabases.delete(dbName);
			};
			openDatabases.set(dbName, db);
			resolve(db);
		};
		req.onerror = () =>
			reject(new Error(req.error?.message || `Failed to open IndexedDB ${dbName}`));
	});
}

export function createIndexedDbBackend(userId: string): OfflineQueueBackend {
	return {
		async loadTasks() {
			if (typeof indexedDB === 'undefined') return [];
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_TASKS, 'readonly');
			const rows = await idbRequestToPromise(tx.objectStore(STORE_TASKS).getAll());
			return rows as TaskDto[];
		},

		async saveTasks(tasks: TaskDto[]) {
			if (typeof indexedDB === 'undefined') return;
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_TASKS, 'readwrite');
			const store = tx.objectStore(STORE_TASKS);
			store.clear();
			for (const task of tasks) {
				store.put(JSON.parse(JSON.stringify(task)) as TaskDto);
			}
			await idbTransactionDone(tx);
		},

		async loadMutations() {
			if (typeof indexedDB === 'undefined') return [];
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_MUTATIONS, 'readonly');
			const rows = (await idbRequestToPromise(
				tx.objectStore(STORE_MUTATIONS).getAll()
			)) as OfflineMutation[];
			return rows.sort((a, b) => a.seq - b.seq || a.createdAtMs - b.createdAtMs);
		},

		async putMutation(mutation: OfflineMutation) {
			if (typeof indexedDB === 'undefined') return;
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
			tx.objectStore(STORE_MUTATIONS).put(structuredClone(mutation));
			await idbTransactionDone(tx);
		},

		async replaceTaskMutations(taskId: string, replacements: OfflineMutation[]) {
			if (typeof indexedDB === 'undefined') return;
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
			const store = tx.objectStore(STORE_MUTATIONS);
			const existing = (await idbRequestToPromise(store.getAll())) as OfflineMutation[];
			for (const item of existing) {
				if (item.taskId === taskId) {
					store.delete(item.mutationId);
				}
			}
			for (const item of replacements) {
				store.put(structuredClone(item));
			}
			await idbTransactionDone(tx);
		},

		async deleteMutation(mutationId: string) {
			if (typeof indexedDB === 'undefined') return;
			const db = await openUserDatabase(userId);
			const tx = db.transaction(STORE_MUTATIONS, 'readwrite');
			tx.objectStore(STORE_MUTATIONS).delete(mutationId);
			await idbTransactionDone(tx);
		},

		async clearAll() {
			if (typeof indexedDB === 'undefined') return;
			const db = await openUserDatabase(userId);
			const tx = db.transaction([STORE_TASKS, STORE_MUTATIONS], 'readwrite');
			tx.objectStore(STORE_TASKS).clear();
			tx.objectStore(STORE_MUTATIONS).clear();
			await idbTransactionDone(tx);
		}
	};
}

export function createMemoryQueueBackend(): OfflineQueueBackend {
	let tasks: TaskDto[] = [];
	const mutations = new Map<string, OfflineMutation>();

	return {
		loadTasks() {
			return Promise.resolve(structuredClone(tasks));
		},
		saveTasks(next: TaskDto[]) {
			tasks = structuredClone(next);
			return Promise.resolve();
		},
		loadMutations() {
			const list = Array.from(mutations.values()).sort(
				(a, b) => a.seq - b.seq || a.createdAtMs - b.createdAtMs
			);
			return Promise.resolve(structuredClone(list));
		},
		putMutation(mutation: OfflineMutation) {
			mutations.set(mutation.mutationId, structuredClone(mutation));
			return Promise.resolve();
		},
		replaceTaskMutations(taskId: string, replacements: OfflineMutation[]) {
			for (const [id, item] of mutations.entries()) {
				if (item.taskId === taskId) mutations.delete(id);
			}
			for (const item of replacements) {
				mutations.set(item.mutationId, structuredClone(item));
			}
			return Promise.resolve();
		},
		deleteMutation(mutationId: string) {
			mutations.delete(mutationId);
			return Promise.resolve();
		},
		clearAll() {
			tasks = [];
			mutations.clear();
			return Promise.resolve();
		}
	};
}

async function deleteIndexedDbByName(dbName: string): Promise<void> {
	const existing = openDatabases.get(dbName);
	if (existing) {
		existing.close();
		openDatabases.delete(dbName);
	}
	if (typeof indexedDB === 'undefined') return;
	await new Promise<void>((resolve) => {
		const req = indexedDB.deleteDatabase(dbName);
		req.onsuccess = () => resolve();
		req.onerror = () => resolve();
		req.onblocked = () => resolve();
	});
}

export async function wipeAllFocusFlowIdb(): Promise<void> {
	const names = new Set<string>(openDatabases.keys());

	if (browser) {
		try {
			const raw = localStorage.getItem(IDB_REGISTRY_STORAGE_KEY);
			const parsed = raw ? (JSON.parse(raw) as unknown) : [];
			if (Array.isArray(parsed)) {
				for (const item of parsed) {
					if (typeof item === 'string' && item.startsWith(DB_NAME_PREFIX)) {
						names.add(item);
					}
				}
			}
		} catch {
			// Ignore malformed storage
		}
	}

	if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
		try {
			const dbs = await indexedDB.databases();
			for (const info of dbs) {
				if (info.name?.startsWith(DB_NAME_PREFIX)) {
					names.add(info.name);
				}
			}
		} catch {
			// Ignore browsers blocking databases() enumeration
		}
	}

	await Promise.all(Array.from(names, (name) => deleteIndexedDbByName(name)));

	if (browser) {
		try {
			localStorage.removeItem(IDB_REGISTRY_STORAGE_KEY);
			localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
		} catch {
			// Ignore storage errors
		}
	}
}

export async function ensureActiveUserPartition(userId: string): Promise<void> {
	if (!browser || !userId) return;
	let previousUserId: string | null;
	try {
		previousUserId = localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
	} catch {
		return;
	}

	if (previousUserId && previousUserId !== userId) {
		await wipeAllFocusFlowIdb();
	}

	try {
		localStorage.setItem(ACTIVE_USER_STORAGE_KEY, userId);
	} catch {
		// Ignore storage quota errors
	}
}

export function buildOptimisticTaskFromCreate(
	userId: string,
	payload: CreateTaskInput,
	nowIsoStr: string
): TaskDto {
	const taskId = payload.id ?? crypto.randomUUID();
	const nowMs = Date.parse(nowIsoStr);
	const deadlineMs = payload.deadlineAt ? Date.parse(payload.deadlineAt) : null;
	const scheduledMs = payload.scheduledAt ? Date.parse(payload.scheduledAt) : null;
	const anchorMs = deadlineMs ?? scheduledMs;
	const startState = applyTaskStatusTransition(
		{
			status: 'not_started',
			startedAt: null,
			activeRunStartedAt: null,
			loggedSeconds: 0,
			completedAt: null
		},
		payload.status ?? 'not_started',
		nowMs
	);

	return {
		id: taskId,
		userId,
		title: payload.title,
		description: payload.description ?? '',
		status: startState.status,
		priority: payload.priority ?? 'medium',
		horizon: payload.horizon ?? 'today',
		scheduledAt: payload.scheduledAt ?? null,
		deadlineAt: payload.deadlineAt ?? null,
		estimatedMinutes: payload.estimatedMinutes ?? null,
		startedAt: startState.startedAt,
		activeRunStartedAt: startState.activeRunStartedAt,
		loggedSeconds: startState.loggedSeconds,
		completedAt: startState.completedAt,
		repeat: payload.repeat ?? 'none',
		repeatSeriesId: null,
		repeatSourceId: null,
		spawnedNextTaskId: null,
		recurrenceAnchor: null,
		channels: payload.channels ?? { webPush: true, email: true },
		reminders: (payload.reminders ?? []).map((rem) => {
			const triggerMs = rem.triggerAt
				? Date.parse(rem.triggerAt)
				: anchorMs !== null && rem.offsetMinutes !== null && rem.offsetMinutes !== undefined
					? anchorMs - rem.offsetMinutes * 60_000
					: nowMs;
			return {
				id: rem.id ?? crypto.randomUUID(),
				triggerAt: new Date(triggerMs).toISOString(),
				offsetMinutes: rem.offsetMinutes ?? null,
				channels: rem.channels ?? payload.channels ?? { webPush: true, email: true },
				status: 'pending',
				webPushState: 'pending',
				emailState: 'pending',
				sentAt: null
			};
		}),
		version: 1,
		deletedAt: null,
		createdAt: nowIsoStr,
		updatedAt: nowIsoStr
	};
}

export function applyOptimisticUpdateToTask(
	current: TaskDto,
	patch: UpdateTaskInput,
	nowIsoStr: string
): TaskDto {
	const atMs = patch.clientTimestamp ? Date.parse(patch.clientTimestamp) : Date.parse(nowIsoStr);
	const statusState = patch.status
		? applyTaskStatusTransition(
				{
					status: current.status,
					startedAt: current.startedAt,
					activeRunStartedAt: current.activeRunStartedAt,
					loggedSeconds: current.loggedSeconds,
					completedAt: current.completedAt
				},
				patch.status,
				Number.isFinite(atMs) ? atMs : Date.now(),
				patch.offlineElapsedDeltaSeconds ?? 0
			)
		: null;

	const snoozeShiftMs = patch.snoozeMinutes ? patch.snoozeMinutes * 60_000 : 0;
	const baseDeadlineMs =
		current.deadlineAt !== null
			? Date.parse(current.deadlineAt)
			: Date.parse(nowIsoStr) + snoozeShiftMs;

	return {
		...current,
		title: patch.title ?? current.title,
		description: patch.description ?? current.description,
		priority: patch.priority ?? current.priority,
		horizon: patch.horizon ?? current.horizon,
		scheduledAt: patch.scheduledAt !== undefined ? patch.scheduledAt : current.scheduledAt,
		deadlineAt: patch.snoozeMinutes
			? new Date(
					Math.max(Date.now(), current.deadlineAt ? baseDeadlineMs : Date.now()) + snoozeShiftMs
				).toISOString()
			: patch.deadlineAt !== undefined
				? patch.deadlineAt
				: current.deadlineAt,
		estimatedMinutes:
			patch.estimatedMinutes !== undefined ? patch.estimatedMinutes : current.estimatedMinutes,
		repeat: patch.repeat ?? current.repeat,
		channels: patch.channels ?? current.channels,
		status: statusState ? statusState.status : current.status,
		startedAt: statusState ? statusState.startedAt : current.startedAt,
		activeRunStartedAt: statusState ? statusState.activeRunStartedAt : current.activeRunStartedAt,
		loggedSeconds: statusState ? statusState.loggedSeconds : current.loggedSeconds,
		completedAt: statusState ? statusState.completedAt : current.completedAt,
		version: current.version + 1,
		updatedAt: nowIsoStr
	};
}

export class OfflineQueueCoordinator {
	readonly userId: string;
	private readonly backend: OfflineQueueBackend;
	private readonly fetchFn: typeof fetch;
	private nextSeq = Date.now();

	constructor(options: { userId: string; backend?: OfflineQueueBackend; fetchFn?: typeof fetch }) {
		this.userId = options.userId;
		this.backend = options.backend ?? createIndexedDbBackend(options.userId);
		this.fetchFn = options.fetchFn ?? fetch;
	}

	async withLock<T>(fn: () => Promise<T>): Promise<T> {
		const lockName = `focusflow-offline-queue-${this.userId}`;
		if (typeof navigator !== 'undefined' && navigator.locks?.request) {
			return await navigator.locks.request(lockName, fn);
		}

		const previous = fallbackLocks.get(lockName) ?? Promise.resolve();
		const run = previous.then(fn, fn);
		fallbackLocks.set(lockName, run);
		try {
			return await run;
		} finally {
			if (fallbackLocks.get(lockName) === run) {
				fallbackLocks.delete(lockName);
			}
		}
	}

	private allocateSeq(): number {
		const now = Date.now();
		this.nextSeq = Math.max(now, this.nextSeq + 1);
		return this.nextSeq;
	}

	async loadCachedTasks(): Promise<TaskDto[]> {
		return await this.backend.loadTasks();
	}

	async saveCachedTasks(tasks: TaskDto[]): Promise<void> {
		await this.withLock(async () => {
			await this.backend.saveTasks(tasks);
		});
	}

	async listPendingMutations(): Promise<OfflineMutation[]> {
		return await this.backend.loadMutations();
	}

	async enqueueCreate(payload: CreateTaskInput): Promise<OfflineMutation> {
		const taskId = payload.id ?? crypto.randomUUID();
		const mutationId = payload.idempotencyKey ?? crypto.randomUUID();
		const mutation: OfflineMutation = {
			mutationId,
			seq: this.allocateSeq(),
			taskId,
			kind: 'create',
			createdAtMs: Date.now(),
			createPayload: { ...payload, id: taskId, idempotencyKey: mutationId }
		};
		await this.withLock(() => this.backend.putMutation(mutation));
		return mutation;
	}

	async enqueueUpdate(taskId: string, patch: UpdateTaskInput): Promise<OfflineMutation> {
		const mutationId = patch.mutationId ?? crypto.randomUUID();
		const mutation: OfflineMutation = {
			mutationId,
			seq: this.allocateSeq(),
			taskId,
			kind: 'update',
			createdAtMs: Date.now(),
			expectedVersion: patch.expectedVersion,
			updatePatch: { ...patch, mutationId }
		};
		await this.withLock(() => this.backend.putMutation(mutation));
		return mutation;
	}

	async enqueueDelete(taskId: string, mutationId = crypto.randomUUID()): Promise<OfflineMutation> {
		const mutation: OfflineMutation = {
			mutationId,
			seq: this.allocateSeq(),
			taskId,
			kind: 'delete',
			createdAtMs: Date.now()
		};
		await this.withLock(() => this.backend.putMutation(mutation));
		return mutation;
	}

	async enqueueRestore(taskId: string, mutationId = crypto.randomUUID()): Promise<OfflineMutation> {
		const mutation: OfflineMutation = {
			mutationId,
			seq: this.allocateSeq(),
			taskId,
			kind: 'restore',
			createdAtMs: Date.now()
		};
		await this.withLock(() => this.backend.putMutation(mutation));
		return mutation;
	}

	async mergeServerSnapshotWithQueue(serverTasks: TaskDto[]): Promise<TaskDto[]> {
		const mutations = await this.listPendingMutations();
		if (mutations.length === 0) return serverTasks;

		const map = new Map<string, TaskDto>(serverTasks.map((t) => [t.id, t]));
		for (const mutation of mutations) {
			const ts = new Date(mutation.createdAtMs).toISOString();
			if (mutation.kind === 'create' && mutation.createPayload) {
				if (!map.has(mutation.taskId)) {
					map.set(
						mutation.taskId,
						buildOptimisticTaskFromCreate(this.userId, mutation.createPayload, ts)
					);
				}
			} else if (mutation.kind === 'update' && mutation.updatePatch) {
				const existing = map.get(mutation.taskId);
				if (existing) {
					map.set(mutation.taskId, applyOptimisticUpdateToTask(existing, mutation.updatePatch, ts));
				}
			} else if (mutation.kind === 'delete') {
				map.delete(mutation.taskId);
			}
		}

		return Array.from(map.values());
	}

	async acceptServerForTask(taskId: string): Promise<void> {
		await this.withLock(() => this.backend.replaceTaskMutations(taskId, []));
	}

	async rebaseTaskForKeepMine(taskId: string, serverVersion: number): Promise<void> {
		await this.withLock(async () => {
			const all = await this.backend.loadMutations();
			const taskMutations = all.filter((m) => m.taskId === taskId);
			let versionCursor = serverVersion;
			const rebased = taskMutations.map((m) => {
				if (m.kind !== 'update') return m;
				const nextExpected = versionCursor;
				versionCursor += 1;
				return {
					...m,
					expectedVersion: nextExpected,
					updatePatch: m.updatePatch
						? { ...m.updatePatch, expectedVersion: nextExpected }
						: undefined
				};
			});
			await this.backend.replaceTaskMutations(taskId, rebased);
		});
	}

	async flush(): Promise<FlushResult> {
		return await this.withLock(async () => {
			const mutations = await this.backend.loadMutations();
			const blockedTaskIds = new Set<string>();
			const versionByTask = new Map<string, number>();
			const updatedTasks: TaskDto[] = [];
			const spawnedTasks: TaskDto[] = [];
			const deletedTaskIds: string[] = [];
			const conflicts: OfflineConflictItem[] = [];

			let syncedCount = 0;
			let aborted = false;
			let unauthorized = false;

			for (const mutation of mutations) {
				if (blockedTaskIds.has(mutation.taskId)) continue;

				const step = await this.sendSingleMutation(mutation, versionByTask.get(mutation.taskId));
				if (step.kind === 'network_abort' || step.kind === 'retryable_http') {
					aborted = true;
					break;
				}
				if (step.kind === 'unauthorized') {
					aborted = true;
					unauthorized = true;
					break;
				}
				if (step.kind === 'conflict') {
					blockedTaskIds.add(mutation.taskId);
					conflicts.push({
						taskId: mutation.taskId,
						mutationId: mutation.mutationId,
						localPatch: mutation.updatePatch ?? {},
						serverTask: step.latest,
						reason: 'Updated on another device while offline',
						fromQueue: true
					});
					continue;
				}
				if (step.kind === 'rejected') {
					blockedTaskIds.add(mutation.taskId);
					continue;
				}
				if (step.kind !== 'ok') continue;

				await this.backend.deleteMutation(mutation.mutationId);
				syncedCount += 1;
				if (step.deletedId) {
					deletedTaskIds.push(step.deletedId);
				}
				if (step.task) {
					versionByTask.set(step.task.id, step.task.version);
					updatedTasks.push(step.task);
				}
				if (step.spawnedNextTask) {
					spawnedTasks.push(step.spawnedNextTask);
				}
			}

			const remaining = await this.backend.loadMutations();
			return {
				syncedCount,
				remainingCount: remaining.length,
				updatedTasks,
				spawnedTasks,
				deletedTaskIds,
				conflicts,
				aborted,
				unauthorized
			};
		});
	}

	private async sendSingleMutation(
		mutation: OfflineMutation,
		latestKnownVersion?: number
	): Promise<
		| { kind: 'ok'; task?: TaskDto; spawnedNextTask?: TaskDto | null; deletedId?: string }
		| { kind: 'conflict'; latest: TaskDto }
		| { kind: 'unauthorized' | 'retryable_http' | 'network_abort' | 'rejected' }
	> {
		let res: Response;
		try {
			res = await this.performFetch(mutation, latestKnownVersion);
		} catch {
			return { kind: 'network_abort' };
		}

		if (res.status === 401) return { kind: 'unauthorized' };
		if (res.status === 429 || res.status >= 500) return { kind: 'retryable_http' };

		if (res.status === 409) {
			const body = (await res.json().catch(() => ({}))) as { latest?: TaskDto };
			if (body.latest) return { kind: 'conflict', latest: body.latest };
			return { kind: 'rejected' };
		}

		if (mutation.kind === 'delete' && (res.status === 404 || res.status === 410)) {
			return { kind: 'ok', deletedId: mutation.taskId };
		}

		if (!res.ok) return { kind: 'rejected' };

		if (mutation.kind === 'delete') {
			return { kind: 'ok', deletedId: mutation.taskId };
		}

		const body = (await res.json().catch(() => ({}))) as {
			task?: TaskDto;
			spawnedNextTask?: TaskDto | null;
		};
		return { kind: 'ok', task: body.task, spawnedNextTask: body.spawnedNextTask ?? null };
	}

	private performFetch(mutation: OfflineMutation, latestKnownVersion?: number): Promise<Response> {
		if (mutation.kind === 'create' && mutation.createPayload) {
			return this.fetchFn('/api/tasks', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(mutation.createPayload)
			});
		}

		if (mutation.kind === 'update' && mutation.updatePatch) {
			const expectedVersion = latestKnownVersion ?? mutation.expectedVersion;
			return this.fetchFn(`/api/tasks/${mutation.taskId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					...mutation.updatePatch,
					expectedVersion,
					mutationId: mutation.mutationId
				})
			});
		}

		if (mutation.kind === 'restore') {
			return this.fetchFn(`/api/tasks/${mutation.taskId}/restore`, {
				method: 'POST'
			});
		}

		return this.fetchFn(
			`/api/tasks/${mutation.taskId}?mutationId=${encodeURIComponent(mutation.mutationId)}`,
			{ method: 'DELETE' }
		);
	}
}
