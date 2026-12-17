export class ClockStore {
	nowMs = $state(Date.now());
	private intervalId: ReturnType<typeof setInterval> | null = null;
	private cleanupVisibility: (() => void) | null = null;

	constructor(initialNowMs = Date.now()) {
		this.nowMs = initialNowMs;
	}

	tick(nowMs = Date.now()): void {
		this.nowMs = nowMs;
	}

	start(): void {
		if (typeof window === 'undefined' || this.intervalId !== null) return;

		this.tick();
		this.intervalId = setInterval(() => {
			if (document.visibilityState === 'visible') {
				this.tick();
			}
		}, 1000);

		const onVisibility = () => {
			if (document.visibilityState === 'visible') {
				this.tick();
			}
		};
		document.addEventListener('visibilitychange', onVisibility);
		this.cleanupVisibility = () => {
			document.removeEventListener('visibilitychange', onVisibility);
		};
	}

	stop(): void {
		if (this.intervalId !== null) {
			clearInterval(this.intervalId);
			this.intervalId = null;
		}
		if (this.cleanupVisibility) {
			this.cleanupVisibility();
			this.cleanupVisibility = null;
		}
	}
}
