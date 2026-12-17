import '../layout.css';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ClockStore } from '#lib/stores/clock.svelte.ts';
import { NotificationsStore } from '#lib/stores/notifications.svelte.ts';
import { PreferencesStore } from '#lib/stores/preferences.svelte.ts';
import { TasksStore } from '#lib/stores/tasks.svelte.ts';
import { FOCUSFLOW_CTX_KEY, type FocusFlowContext } from '#lib/stores/context.ts';
import OverviewPage from './+page.svelte';

describe('Overview +page.svelte mobile responsiveness', () => {
	afterEach(async () => {
		await page.viewport(1280, 800);
	});

	it('fits cleanly inside 320px viewport without right-edge clipping', async () => {
		await page.viewport(320, 906);

		const clock = new ClockStore();
		const preferences = new PreferencesStore({
			theme: 'dark',
			timezone: 'Asia/Kolkata',
			timezoneMode: 'manual',
			soundEnabled: true,
			notificationEmail: 'user@example.com',
			notificationEmailVerified: true,
			defaultChannels: { webPush: true, email: true },
			defaultReminderOffsetMinutes: 15
		});
		const tasks = new TasksStore({ initialTasks: [], userId: 'u1', clock, prefs: preferences });
		const notifications = new NotificationsStore({ prefs: preferences, tasks });

		const ctx: FocusFlowContext = {
			clock,
			preferences,
			tasks,
			notifications,
			userName: 'Test User'
		};

		await render(OverviewPage, {
			context: new Map([[FOCUSFLOW_CTX_KEY, ctx]])
		});

		await expect.element(page.getByRole('textbox', { name: 'Search tasks' })).toBeVisible();
		expect(document.body.textContent).not.toContain('Test 5s Alert');

		const bounds = await vi.waitFor(() => {
			const searchInput = document.querySelector('#focusflow-search');
			const metricCards = Array.from(document.querySelectorAll('div.grid-cols-3 > a'));
			const cards = Array.from(document.querySelectorAll('.surface-card'));
			if (!searchInput || metricCards.length !== 3 || cards.length === 0)
				throw new Error('Not mounted');
			const maxCardRight = Math.max(...cards.map((c) => c.getBoundingClientRect().right));
			const metricBottom = Math.max(...metricCards.map((c) => c.getBoundingClientRect().bottom));
			const metricTop = Math.min(...metricCards.map((c) => c.getBoundingClientRect().top));
			return {
				scrollWidth: document.documentElement.scrollWidth,
				innerWidth: window.innerWidth,
				searchRight: searchInput.getBoundingClientRect().right,
				maxCardRight,
				stripHeight: metricBottom - metricTop
			};
		});

		expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.innerWidth);
		expect(bounds.searchRight).toBeLessThanOrEqual(320);
		expect(bounds.maxCardRight).toBeLessThanOrEqual(320);
		// Compact 1-row 3-column summary strip instead of 260px+ vertically stacked cards
		expect(bounds.stripHeight).toBeLessThanOrEqual(80);
	});
});
