import crypto from 'node:crypto';
import type { Db } from 'mongodb';
import { z } from 'zod';
import { isValidIanaTimeZone, normalizeTimeZone } from '#lib/domain/task.ts';
import { getDb } from '#lib/server/db/client.ts';
import type { PreferencesSnapshot } from '#lib/stores/preferences.svelte.ts';

export interface PendingEmailVerification {
	email: string;
	codeHash: string;
	expiresAt: Date;
	attempts: number;
}

export interface UserPreferencesDocument {
	_id: string;
	theme: 'dark' | 'light';
	timezone: string;
	timezoneMode: 'auto' | 'manual';
	soundEnabled: boolean;
	notificationEmail: string;
	notificationEmailVerified: boolean;
	pendingEmailVerification: PendingEmailVerification | null;
	defaultChannels: {
		webPush: boolean;
		email: boolean;
	};
	defaultReminderOffsetMinutes: number | null;
	updatedAt: Date;
}

export const UpdatePreferencesSchema = z.object({
	theme: z.enum(['dark', 'light']).optional(),
	timezone: z
		.string()
		.trim()
		.refine((tz) => isValidIanaTimeZone(tz), 'Invalid IANA timezone')
		.optional(),
	timezoneMode: z.enum(['auto', 'manual']).optional(),
	soundEnabled: z.boolean().optional(),
	notificationEmail: z.email('Invalid email address').optional(),
	defaultChannels: z
		.object({
			webPush: z.boolean(),
			email: z.boolean()
		})
		.optional(),
	defaultReminderOffsetMinutes: z.number().int().min(0).max(43200).nullable().optional()
});

export type UpdatePreferencesInput = z.infer<typeof UpdatePreferencesSchema>;

export interface PreferencesResponseDto extends PreferencesSnapshot {
	pendingEmail: string | null;
}

export function hashOtpCode(userId: string, email: string, code: string): string {
	return crypto
		.createHash('sha256')
		.update(`${userId}:${email.toLowerCase()}:${code.trim()}`)
		.digest('hex');
}

function toDto(doc: UserPreferencesDocument): PreferencesResponseDto {
	return {
		theme: doc.theme,
		timezone: doc.timezone,
		timezoneMode: doc.timezoneMode,
		soundEnabled: doc.soundEnabled,
		notificationEmail: doc.notificationEmail,
		notificationEmailVerified: doc.notificationEmailVerified,
		defaultChannels: doc.defaultChannels,
		defaultReminderOffsetMinutes: doc.defaultReminderOffsetMinutes,
		pendingEmail: doc.pendingEmailVerification?.email ?? null
	};
}

export async function getOrCreatePreferences(
	userId: string,
	googleEmail: string,
	fallbackTimezone = 'UTC',
	dbOverride?: Db
): Promise<PreferencesResponseDto> {
	const db = dbOverride ?? (await getDb());
	const col = db.collection<UserPreferencesDocument>('user_preferences');
	const existing = await col.findOne({ _id: userId });
	if (existing) return toDto(existing);

	const doc: UserPreferencesDocument = {
		_id: userId,
		theme: 'dark',
		timezone: normalizeTimeZone(fallbackTimezone, 'UTC'),
		timezoneMode: 'auto',
		soundEnabled: true,
		notificationEmail: googleEmail,
		notificationEmailVerified: true,
		pendingEmailVerification: null,
		defaultChannels: { webPush: true, email: true },
		defaultReminderOffsetMinutes: 15,
		updatedAt: new Date()
	};

	await col.insertOne(doc);
	return toDto(doc);
}

export async function updatePreferences(
	userId: string,
	googleEmail: string,
	input: UpdatePreferencesInput,
	fallbackTimezone = 'UTC',
	dbOverride?: Db
): Promise<{
	prefs: PreferencesResponseDto;
	pendingOtpToSend: { email: string; code: string } | null;
}> {
	const db = dbOverride ?? (await getDb());
	const col = db.collection<UserPreferencesDocument>('user_preferences');
	await getOrCreatePreferences(userId, googleEmail, fallbackTimezone, db);

	const current = await col.findOne({ _id: userId });
	if (!current) {
		throw new Error('Failed to load user preferences');
	}

	const now = new Date();
	const updates: Partial<UserPreferencesDocument> = {
		updatedAt: now
	};

	if (input.theme !== undefined) updates.theme = input.theme;
	if (input.timezoneMode !== undefined) updates.timezoneMode = input.timezoneMode;
	if (input.timezone !== undefined)
		updates.timezone = normalizeTimeZone(input.timezone, current.timezone);
	if (input.soundEnabled !== undefined) updates.soundEnabled = input.soundEnabled;
	if (input.defaultChannels !== undefined) updates.defaultChannels = input.defaultChannels;
	if (input.defaultReminderOffsetMinutes !== undefined) {
		updates.defaultReminderOffsetMinutes = input.defaultReminderOffsetMinutes;
	}

	let pendingOtpToSend: { email: string; code: string } | null = null;

	if (input.notificationEmail !== undefined) {
		const requested = input.notificationEmail.trim();
		if (requested.toLowerCase() === googleEmail.trim().toLowerCase()) {
			updates.notificationEmail = googleEmail.trim();
			updates.notificationEmailVerified = true;
			updates.pendingEmailVerification = null;
		} else if (requested.toLowerCase() !== current.notificationEmail.toLowerCase()) {
			const code = String(crypto.randomInt(100000, 1000000));
			updates.pendingEmailVerification = {
				email: requested,
				codeHash: hashOtpCode(userId, requested, code),
				expiresAt: new Date(now.getTime() + 15 * 60_000),
				attempts: 0
			};
			pendingOtpToSend = { email: requested, code };
		}
	}

	const updated = await col.findOneAndUpdate(
		{ _id: userId },
		{ $set: updates },
		{ returnDocument: 'after' }
	);

	return {
		prefs: toDto(updated ?? { ...current, ...updates }),
		pendingOtpToSend
	};
}

export async function confirmNotificationEmailOtp(
	userId: string,
	code: string,
	dbOverride?: Db
): Promise<{ ok: true; prefs: PreferencesResponseDto } | { ok: false; error: string }> {
	const db = dbOverride ?? (await getDb());
	const col = db.collection<UserPreferencesDocument>('user_preferences');
	const doc = await col.findOne({ _id: userId });

	if (!doc?.pendingEmailVerification) {
		return { ok: false, error: 'No pending email verification request found.' };
	}

	const pending = doc.pendingEmailVerification;
	if (pending.expiresAt.getTime() < Date.now()) {
		await col.updateOne({ _id: userId }, { $set: { pendingEmailVerification: null } });
		return { ok: false, error: 'Verification code expired. Please request a new code.' };
	}

	if (pending.attempts >= 5) {
		await col.updateOne({ _id: userId }, { $set: { pendingEmailVerification: null } });
		return { ok: false, error: 'Too many invalid attempts. Please request a new code.' };
	}

	const expectedBuf = Buffer.from(pending.codeHash, 'hex');
	const actualBuf = Buffer.from(hashOtpCode(userId, pending.email, code), 'hex');

	if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
		await col.updateOne({ _id: userId }, { $inc: { 'pendingEmailVerification.attempts': 1 } });
		return { ok: false, error: 'Invalid verification code.' };
	}

	const updated = await col.findOneAndUpdate(
		{ _id: userId },
		{
			$set: {
				notificationEmail: pending.email,
				notificationEmailVerified: true,
				pendingEmailVerification: null,
				updatedAt: new Date()
			}
		},
		{ returnDocument: 'after' }
	);

	return {
		ok: true,
		prefs: toDto(updated ?? doc)
	};
}

/**
 * Disables email reminders for a user across preferences, active tasks, and pending reminders.
 * Used by the signed RFC 8058 one-click unsubscribe endpoint.
 */
export async function disableEmailRemindersForUser(
	userId: string,
	dbOverride?: Db
): Promise<void> {
	const db = dbOverride ?? (await getDb());
	const now = new Date();

	await Promise.all([
		db.collection<UserPreferencesDocument>('user_preferences').updateOne(
			{ _id: userId },
			{
				$set: {
					'defaultChannels.email': false,
					updatedAt: now
				}
			}
		),
		db
			.collection('tasks')
			.updateMany(
				{ userId, deletedAt: null, status: { $ne: 'completed' }, 'channels.email': true },
				{ $set: { 'channels.email': false, updatedAt: now } }
			),
		db
			.collection('task_reminders')
			.updateMany(
				{ userId, deletedAt: null, status: 'pending', 'channels.email': true },
				{ $set: { 'channels.email': false, emailState: 'skipped', updatedAt: now } }
			)
	]);
}
