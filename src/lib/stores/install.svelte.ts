import { INSTALL_DISMISS_STORAGE_KEY, isIosNeedsInstall } from '#lib/client/push-manager.ts';

const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export class PwaInstallStore {
	deferredPrompt = $state<BeforeInstallPromptEvent | null>(null);
	isStandalone = $state(false);
	isIosSafari = $state(false);
	bannerVisible = $state(false);
	installing = $state(false);
	manualHintOpen = $state(false);

	canNativeInstall = $derived(Boolean(this.deferredPrompt));

	private beforeInstallListener: ((ev: Event) => void) | null = null;
	private installedListener: (() => void) | null = null;
	private started = false;

	private detectStandalone(): boolean {
		if (typeof window === 'undefined') return false;
		return (
			window.matchMedia('(display-mode: standalone)').matches ||
			('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true)
		);
	}

	private detectMobile(): boolean {
		if (typeof window === 'undefined') return false;
		return (
			window.matchMedia('(max-width: 767px)').matches ||
			/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
		);
	}

	private isRecentlyDismissed(): boolean {
		try {
			const raw = localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY);
			if (!raw) return false;
			const ts = Number.parseInt(raw, 10);
			return Number.isFinite(ts) && Date.now() - ts < DISMISS_TTL_MS;
		} catch {
			return false;
		}
	}

	start(forceVisible = false): void {
		if (typeof window === 'undefined') return;
		if (!this.started) {
			this.started = true;
			const standalone = this.detectStandalone();
			this.isStandalone = standalone;
			this.isIosSafari = isIosNeedsInstall();

			if (!standalone && (forceVisible || (this.detectMobile() && !this.isRecentlyDismissed()))) {
				this.bannerVisible = true;
			}
		} else if (forceVisible && !this.isStandalone) {
			this.bannerVisible = true;
		}

		if (!this.beforeInstallListener) {
			this.beforeInstallListener = (ev: Event) => {
				ev.preventDefault();
				this.deferredPrompt = ev as BeforeInstallPromptEvent;
				this.manualHintOpen = false;
				if (!this.detectStandalone() && !this.isRecentlyDismissed() && this.detectMobile()) {
					this.bannerVisible = true;
				}
			};
			window.addEventListener('beforeinstallprompt', this.beforeInstallListener);
		}

		if (!this.installedListener) {
			this.installedListener = () => {
				this.deferredPrompt = null;
				this.isStandalone = true;
				this.bannerVisible = false;
				this.manualHintOpen = false;
			};
			window.addEventListener('appinstalled', this.installedListener);
		}
	}

	stop(): void {
		if (typeof window === 'undefined') return;
		this.started = false;
		if (this.beforeInstallListener) {
			window.removeEventListener('beforeinstallprompt', this.beforeInstallListener);
			this.beforeInstallListener = null;
		}
		if (this.installedListener) {
			window.removeEventListener('appinstalled', this.installedListener);
			this.installedListener = null;
		}
	}

	dismissBanner(): void {
		this.bannerVisible = false;
		try {
			localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(Date.now()));
		} catch {
			// Ignore storage failures
		}
	}

	async promptInstall(): Promise<'accepted' | 'dismissed' | 'manual'> {
		if (this.isStandalone) return 'accepted';
		if (!this.deferredPrompt) {
			this.manualHintOpen = !this.manualHintOpen;
			return 'manual';
		}

		if (this.installing) return 'dismissed';
		this.installing = true;
		try {
			await this.deferredPrompt.prompt();
			const choice = await this.deferredPrompt.userChoice;
			this.deferredPrompt = null;
			if (choice.outcome === 'accepted') {
				this.isStandalone = true;
				this.bannerVisible = false;
				this.manualHintOpen = false;
			} else {
				this.dismissBanner();
			}
			return choice.outcome;
		} finally {
			this.installing = false;
		}
	}
}
