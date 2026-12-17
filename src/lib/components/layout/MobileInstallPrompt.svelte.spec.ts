import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { INSTALL_DISMISS_STORAGE_KEY } from '#lib/client/push-manager.ts';
import MobileInstallPrompt from './MobileInstallPrompt.svelte';

describe('MobileInstallPrompt.svelte', () => {
	it('triggers native install via beforeinstallprompt and hides when accepted', async () => {
		localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY);
		await page.viewport(390, 844);

		await render(MobileInstallPrompt, { props: { forceVisible: true } });
		const heading = page.getByRole('heading', { name: 'Install FocusFlow App' });
		await expect.element(heading).toBeVisible();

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
		await expect.element(heading).not.toBeInTheDocument();
	});

	it('persists dismissal timestamp across renders', async () => {
		localStorage.removeItem(INSTALL_DISMISS_STORAGE_KEY);
		await page.viewport(390, 844);

		await render(MobileInstallPrompt, { props: { forceVisible: true } });
		await page.getByRole('button', { name: 'Dismiss install prompt' }).click();
		expect(localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY)).not.toBeNull();
		await expect
			.element(page.getByRole('heading', { name: 'Install FocusFlow App' }))
			.not.toBeInTheDocument();
	});
});
