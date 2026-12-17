import { pushState } from '$app/navigation';

interface ModalHistoryState {
	__ffModalId?: string;
	[key: string]: unknown;
}

function getCurrentModalId(): string | undefined {
	const rawState: unknown = window.history.state;
	if (!rawState || typeof rawState !== 'object') return undefined;
	const stateObj = rawState as Record<string, unknown>;
	if (typeof stateObj.__ffModalId === 'string') return stateObj.__ffModalId;
	const skStates = stateObj['sveltekit:states'];
	if (skStates && typeof skStates === 'object') {
		const nested = (skStates as Record<string, unknown>).__ffModalId;
		if (typeof nested === 'string') return nested;
	}
	return undefined;
}

function isSvelteKitRouterActive(): boolean {
	const rawState: unknown = window.history.state;
	if (!rawState || typeof rawState !== 'object') return false;
	return 'sveltekit:index' in (rawState as Record<string, unknown>);
}

function pushFallbackEntry(modalId: string): boolean {
	try {
		const rawState: unknown = window.history.state;
		const nextState: ModalHistoryState =
			rawState && typeof rawState === 'object' ? { ...(rawState as Record<string, unknown>) } : {};
		nextState.__ffModalId = modalId;
		History.prototype.pushState.call(window.history, nextState, '');
		return true;
	} catch {
		return false;
	}
}

/**
 * Registers a shallow history entry and popstate/Escape listeners while a modal is open so pressing
 * the mobile or browser Back button closes the modal instead of navigating away from the route.
 */
export function attachModalBackHandler(onRequestClose: () => void): () => void {
	if (typeof window === 'undefined') {
		return () => undefined;
	}

	const modalId = crypto.randomUUID();
	const initialHref = window.location.href;
	let closedViaBack = false;
	let pushedEntry = false;

	if (isSvelteKitRouterActive()) {
		try {
			const result: unknown = pushState('', { __ffModalId: modalId });
			if (result instanceof Promise) {
				void result.catch(() => {
					pushedEntry = pushFallbackEntry(modalId);
				});
			}
			pushedEntry = true;
		} catch {
			pushedEntry = pushFallbackEntry(modalId);
		}
	} else {
		pushedEntry = pushFallbackEntry(modalId);
	}

	const handlePopState = () => {
		closedViaBack = true;
		onRequestClose();
	};

	const handleKeyDown = (event: KeyboardEvent) => {
		if (event.key === 'Escape') {
			onRequestClose();
		}
	};

	window.addEventListener('popstate', handlePopState);
	window.addEventListener('keydown', handleKeyDown);

	return () => {
		window.removeEventListener('popstate', handlePopState);
		window.removeEventListener('keydown', handleKeyDown);

		if (!pushedEntry || closedViaBack) return;
		if (window.location.href !== initialHref) return;

		if (getCurrentModalId() === modalId) {
			try {
				window.history.back();
			} catch {
				// Ignore history rollback failures
			}
		}
	};
}
