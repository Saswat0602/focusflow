import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { INSTALL_DISMISS_STORAGE_KEY } from '#lib/client/push-manager.ts';
import MobileInstallPrompt from './MobileInstallPrompt.svelte';

describe('MobileInstallPrompt.svelte', () => {
	it('shows mobile install prompt, supports beforeinstallprompt install, and persists dismissal', async () => {
		localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY);
		await page.viewport(390, 844);

		await render(MobileInstallPrompt, { props: { forceVisible: true } });
		await expect
			.element(page.getByRole('heading', { name: 'Install FocusFlow App' }))
			.toBeVisible();

		const promptSpy = vi.fn().mockResolvedValue(undefined);
		const installEvent = new Event('beforeinstallprompt', { cancelable: true });
		Object.assign(installEvent, {
			prompt: promptSpy,
			userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' })
		});
		window.dispatchEvent(installEvent);

		const installBtn = page.getByRole('button', { name: 'Install App' });
		await expect.element(installBtn).toBeVisible();
		await installBtn.click();
		expect(promptSpy).toHaveBeenCalledTimes(1);

		// Verify dismissal persistence on fresh render
		localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY);
		await render(MobileInstallPrompt, { props: { forceVisible: true } });
		await page.getByRole('button', { name: 'Dismiss install prompt' }).click();
		expect(localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).not.toBeNull();
	});
});
