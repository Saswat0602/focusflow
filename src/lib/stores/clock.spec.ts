import { describe, expect, it } from 'vitest';
import { isoToLocalParts, localPartsToIso } from '#lib/domain/local-datetime.ts';
import { ClockStore } from './clock.svelte.ts';

describe('ClockStore and local datetime conversions', () => {
	it('ticks cleanly when updated', () => {
		const clock = new ClockStore(1000);
		expect(clock.nowMs).toBe(1000);
		clock.tick(2500);
		expect(clock.nowMs).toBe(2500);
	});

	it('round-trips local date and time in Asia/Kolkata without UTC drift', () => {
		const iso = localPartsToIso('2026-12-17', '18:30', 'Asia/Kolkata');
		expect(iso).toBe('2026-12-17T13:00:00.000Z');
		expect(isoToLocalParts(iso, 'Asia/Kolkata')).toEqual({
			date: '2026-12-17',
			time: '18:30'
		});
	});
});
