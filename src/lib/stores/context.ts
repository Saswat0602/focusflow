import { getContext, setContext } from 'svelte';
import type { ClockStore } from './clock.svelte.ts';
import type { PwaInstallStore } from './install.svelte.ts';
import type { NotificationsStore } from './notifications.svelte.ts';
import type { PreferencesStore } from './preferences.svelte.ts';
import type { TasksStore } from './tasks.svelte.ts';

export interface FocusFlowContext {
	clock: ClockStore;
	preferences: PreferencesStore;
	tasks: TasksStore;
	notifications: NotificationsStore;
	install?: PwaInstallStore;
	userName?: string;
	requestSignOut?: () => void;
}

export const FOCUSFLOW_CTX_KEY = Symbol('focusflow-context');

export function setFocusFlowContext(ctx: FocusFlowContext): void {
	setContext(FOCUSFLOW_CTX_KEY, ctx);
}

export function getFocusFlowContext(): FocusFlowContext {
	return getContext<FocusFlowContext>(FOCUSFLOW_CTX_KEY);
}
