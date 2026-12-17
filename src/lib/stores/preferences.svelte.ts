import { normalizeTimeZone } from '#lib/domain/task.ts';

export type ThemeMode = 'dark' | 'light';
export type TimezoneMode = 'auto' | 'manual';

export interface PreferencesSnapshot {
	theme: ThemeMode;
	timezone: string;
	timezoneMode: TimezoneMode;
	soundEnabled: boolean;
	notificationEmail: string;
	notificationEmailVerified: boolean;
	pendingEmail?: string | null;
	defaultChannels: {
		webPush: boolean;
		email: boolean;
	};
	defaultReminderOffsetMinutes: number | null;
}

export class PreferencesStore {
	theme = $state<ThemeMode>('dark');
	timezone = $state<string>('UTC');
	timezoneMode = $state<TimezoneMode>('auto');
	soundEnabled = $state<boolean>(true);
	notificationEmail = $state<string>('');
	notificationEmailVerified = $state<boolean>(true);
	pendingEmail = $state<string | null>(null);
	defaultChannels = $state<{ webPush: boolean; email: boolean }>({ webPush: true, email: true });
	defaultReminderOffsetMinutes = $state<number | null>(15);

	constructor(initial: PreferencesSnapshot) {
		this.hydrate(initial);
	}

	hydrate(snapshot: PreferencesSnapshot): void {
		this.theme = snapshot.theme === 'light' ? 'light' : 'dark';
		this.timezone = normalizeTimeZone(snapshot.timezone, 'UTC');
		this.timezoneMode = snapshot.timezoneMode === 'manual' ? 'manual' : 'auto';
		this.soundEnabled = snapshot.soundEnabled;
		this.notificationEmail = snapshot.notificationEmail;
		this.notificationEmailVerified = snapshot.notificationEmailVerified;
		if (snapshot.pendingEmail !== undefined) {
			this.pendingEmail = snapshot.pendingEmail;
		}
		this.defaultChannels = { ...snapshot.defaultChannels };
		this.defaultReminderOffsetMinutes = snapshot.defaultReminderOffsetMinutes;
	}

	applyThemeToDom(): void {
		if (typeof document === 'undefined') return;
		const isDark = this.theme === 'dark';
		document.documentElement.classList.toggle('dark', isDark);
		try {
			localStorage.setItem('focusflow_theme', this.theme);
		} catch {
			// Ignore storage failures
		}
	}

	toggleTheme(): void {
		this.theme = this.theme === 'dark' ? 'light' : 'dark';
		this.applyThemeToDom();
	}

	syncDetectedTimezone(): void {
		if (typeof window === 'undefined' || this.timezoneMode === 'manual') return;
		try {
			const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
			if (!detected) return;
			const safe = normalizeTimeZone(detected, this.timezone);
			this.timezone = safe;
			document.cookie = `ff_tz=${encodeURIComponent(safe)}; path=/; max-age=31536000; SameSite=Lax`;
		} catch {
			// Ignore Intl failures
		}
	}
}
