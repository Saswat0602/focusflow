import { expect, test } from '@playwright/test';

test.describe('FocusFlow production build E2E & PWA verification', () => {
	test('enforces auth redirect, API security gates, and security headers', async ({ request }) => {
		const rootRes = await request.get('/', { maxRedirects: 0 });
		expect(rootRes.status()).toBe(303);
		expect(rootRes.headers()['location']).toContain('/login');
		expect(rootRes.headers()['x-content-type-options']).toBe('nosniff');
		expect(rootRes.headers()['x-frame-options']).toBe('DENY');

		const tasksRes = await request.get('/api/tasks');
		expect(tasksRes.status()).toBe(401);
		expect(tasksRes.headers()['cache-control']).toContain('no-store');

		const sseRes = await request.get('/api/notifications/stream');
		expect(sseRes.status()).toBe(401);

		const cronRes = await request.get('/api/cron/reminders', {
			headers: { Authorization: 'Bearer wrong-token' }
		});
		expect(cronRes.status()).toBe(401);
	});

	test('renders FocusFlow branding, default dark mode, theme persistence, and zero responsive overflow', async ({
		page
	}) => {
		const consoleErrors: string[] = [];
		const pageErrors: string[] = [];
		page.on('console', (msg) => {
			if (msg.type() === 'error') consoleErrors.push(msg.text());
		});
		page.on('pageerror', (err) => pageErrors.push(err.message));

		// Mobile 390px viewport audit
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/login');
		await expect(page.getByRole('heading', { name: 'Sign in to FocusFlow' })).toBeVisible();
		await expect(page.getByRole('button', { name: /Continue with Google/i })).toBeVisible();
		await expect(page.locator('html')).toHaveClass(/dark/);

		const mobileOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth
		);
		expect(mobileOverflow).toBe(false);

		// Toggle light mode and confirm persistence across reload
		await page.getByRole('button', { name: 'Toggle Light/Dark Mode' }).click();
		await expect(page.locator('html')).not.toHaveClass(/dark/);
		await page.reload();
		await expect(page.locator('html')).not.toHaveClass(/dark/);

		// Restore dark default cleanly & verify desktop 1440px viewport
		await page.getByRole('button', { name: 'Toggle Light/Dark Mode' }).click();
		await expect(page.locator('html')).toHaveClass(/dark/);
		await page.setViewportSize({ width: 1440, height: 900 });
		const desktopOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth
		);
		expect(desktopOverflow).toBe(false);

		// Offline shell mobile & desktop responsiveness
		await page.goto('/offline');
		await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		const offlineMobileOverflow = await page.evaluate(
			() => document.documentElement.scrollWidth > window.innerWidth
		);
		expect(offlineMobileOverflow).toBe(false);

		expect(pageErrors).toEqual([]);
		expect(consoleErrors).toEqual([]);
	});

	test('registers production Service Worker, serves valid PWA icons/manifest, and falls back to /offline', async ({
		page,
		context,
		request
	}) => {
		const manifestRes = await request.get('/manifest.webmanifest');
		expect(manifestRes.status()).toBe(200);
		const manifest = (await manifestRes.json()) as {
			name: string;
			display: string;
			icons: Array<{ src: string }>;
		};
		expect(manifest.name).toBe('FocusFlow');
		expect(manifest.display).toBe('standalone');
		expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

		for (const icon of manifest.icons) {
			const iconRes = await request.get(icon.src);
			expect(iconRes.status()).toBe(200);
		}

		await page.goto('/login');
		const swActivated = await page.evaluate(async () => {
			if (!('serviceWorker' in navigator)) return false;
			const reg = await navigator.serviceWorker.ready;
			return Boolean(reg.active);
		});
		expect(swActivated).toBe(true);

		// Trigger reload so active SW claims the client cleanly, then verify offline fallback
		await page.reload();
		const hasController = await page.evaluate(() => Boolean(navigator.serviceWorker.controller));
		expect(hasController).toBe(true);

		await context.setOffline(true);
		await page.goto('/non-existent-offline-check');
		await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
		await context.setOffline(false);
	});
});
