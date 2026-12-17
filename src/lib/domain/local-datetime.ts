import { TZDate } from '@date-fns/tz';
import { normalizeTimeZone } from './task.ts';

/**
 * Splits a UTC ISO timestamp into local date ('YYYY-MM-DD') and time ('HH:mm')
 * formatted inside the given IANA timezone for HTML date/time inputs.
 */
export function isoToLocalParts(
	iso: string | null | undefined,
	timezone: string
): { date: string; time: string } {
	if (!iso) return { date: '', time: '' };
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return { date: '', time: '' };

	const tz = normalizeTimeZone(timezone);
	const zoned = new TZDate(parsed, tz);
	const pad = (n: number) => String(n).padStart(2, '0');
	return {
		date: `${zoned.getFullYear()}-${pad(zoned.getMonth() + 1)}-${pad(zoned.getDate())}`,
		time: `${pad(zoned.getHours())}:${pad(zoned.getMinutes())}`
	};
}

/**
 * Combines local date ('YYYY-MM-DD') and optional time ('HH:mm') inside the given IANA
 * timezone into a canonical UTC ISO string.
 * When time is omitted, defaults to 23:59 local time for end-of-day deadlines.
 */
export function localPartsToIso(
	dateStr: string,
	timeStr: string,
	timezone: string,
	fallbackHour = 23,
	fallbackMinute = 59
): string | null {
	const trimmedDate = dateStr.trim();
	if (!trimmedDate) return null;

	const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedDate);
	if (!dateMatch) return null;

	const year = Number.parseInt(dateMatch[1] ?? '0', 10);
	const month = Number.parseInt(dateMatch[2] ?? '1', 10) - 1;
	const day = Number.parseInt(dateMatch[3] ?? '1', 10);

	let hour = fallbackHour;
	let minute = fallbackMinute;
	const trimmedTime = timeStr.trim();
	if (trimmedTime) {
		const timeMatch = /^(\d{2}):(\d{2})$/.exec(trimmedTime);
		if (timeMatch) {
			hour = Number.parseInt(timeMatch[1] ?? '0', 10);
			minute = Number.parseInt(timeMatch[2] ?? '0', 10);
		}
	}

	const tz = normalizeTimeZone(timezone);
	const zoned = new TZDate(year, month, day, hour, minute, 0, 0, tz);
	return Number.isNaN(zoned.getTime()) ? null : new Date(zoned.getTime()).toISOString();
}

export function formatZonedDateTime(iso: string | null, timezone: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return new Intl.DateTimeFormat(undefined, {
		timeZone: normalizeTimeZone(timezone),
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit'
	}).format(d);
}

export function nowIso(): string {
	return new Date().toISOString();
}

export function formatZonedTimeOnly(iso: string | null, timezone: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return new Intl.DateTimeFormat(undefined, {
		timeZone: normalizeTimeZone(timezone),
		hour: 'numeric',
		minute: '2-digit'
	}).format(d);
}

/**
 * Extracts a friendly short display name from a full Google account name.
 */
export function getFirstName(fullName: string | null | undefined): string {
	const cleaned = (fullName ?? '').trim();
	if (!cleaned) return 'there';
	const [first] = cleaned.split(/\s+/);
	return first || 'there';
}

/**
 * Computes timezone-accurate greeting based on local hour of day.
 */
export function getTimeOfDayGreeting(
	nowMs: number,
	timezone: string
): 'Good morning' | 'Good afternoon' | 'Good evening' {
	const tz = normalizeTimeZone(timezone);
	const zoned = new TZDate(new Date(nowMs), tz);
	const hour = zoned.getHours();
	if (hour < 12) return 'Good morning';
	if (hour < 17) return 'Good afternoon';
	return 'Good evening';
}
