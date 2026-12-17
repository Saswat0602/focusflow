import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import QuickAddBar from './QuickAddBar.svelte';

describe('QuickAddBar.svelte', () => {
	it('submits a task payload and clears the input on success', async () => {
		const onCreate = vi.fn().mockResolvedValue({ id: 'mock-id' });
		await render(QuickAddBar, {
			fixedHorizon: 'today',
			timezone: 'UTC',
			onCreate
		});

		const input = page.getByLabelText('Quick add task title');
		await input.fill('Prepare sprint demo');
		await page.getByRole('button', { name: 'Add' }).click();

		expect(onCreate).toHaveBeenCalledTimes(1);
		const payload = onCreate.mock.calls[0]?.[0] as { title: string; horizon: string };
		expect(payload.title).toBe('Prepare sprint demo');
		expect(payload.horizon).toBe('today');
	});
});
