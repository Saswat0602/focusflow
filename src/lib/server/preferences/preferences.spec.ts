import { describe, expect, it } from 'vitest';
import type { Db } from 'mongodb';
import {
	confirmNotificationEmailOtp,
	getOrCreatePreferences,
	updatePreferences,
	type UserPreferencesDocument
} from './preferences-repository.ts';

function createFakePrefsDb() {
	const store = new Map<string, UserPreferencesDocument>();
	const db = {
		collection: () => ({
			findOne: ({ _id }: { _id: string }) => Promise.resolve(store.get(_id) ?? null),
			insertOne: (doc: UserPreferencesDocument) => {
				store.set(doc._id, { ...doc });
				return Promise.resolve({ insertedId: doc._id });
			},
			updateOne: (
				{ _id }: { _id: string },
				update: { $set?: Partial<UserPreferencesDocument>; $inc?: Record<string, number> }
			) => {
				const cur = store.get(_id);
				if (cur) {
					if (update.$set) Object.assign(cur, update.$set);
					if (
						update.$inc &&
						'pendingEmailVerification.attempts' in update.$inc &&
						cur.pendingEmailVerification
					) {
						cur.pendingEmailVerification.attempts +=
							update.$inc['pendingEmailVerification.attempts'] ?? 0;
					}
				}
				return Promise.resolve({ modifiedCount: cur ? 1 : 0 });
			},
			findOneAndUpdate: (
				{ _id }: { _id: string },
				update: { $set?: Partial<UserPreferencesDocument> }
			) => {
				const cur = store.get(_id);
				if (!cur) return Promise.resolve(null);
				if (update.$set) Object.assign(cur, update.$set);
				return Promise.resolve({ ...cur });
			}
		})
	} as unknown as Db;

	return { db, store };
}

describe('preferences-repository', () => {
	it('defaults to dark mode and verified Google email', async () => {
		const { db } = createFakePrefsDb();
		const prefs = await getOrCreatePreferences('u1', 'me@gmail.com', 'Asia/Kolkata', db);
		expect(prefs.theme).toBe('dark');
		expect(prefs.notificationEmail).toBe('me@gmail.com');
		expect(prefs.notificationEmailVerified).toBe(true);
	});

	it('requires 6-digit OTP verification before switching away from Google email', async () => {
		const { db } = createFakePrefsDb();
		const res = await updatePreferences(
			'u1',
			'me@gmail.com',
			{ notificationEmail: 'work@company.com' },
			'UTC',
			db
		);

		expect(res.pendingOtpToSend?.email).toBe('work@company.com');
		expect(res.prefs.notificationEmail).toBe('me@gmail.com');
		expect(res.prefs.pendingEmail).toBe('work@company.com');

		const wrong = await confirmNotificationEmailOtp('u1', '000000', db);
		expect(wrong.ok).toBe(false);

		const right = await confirmNotificationEmailOtp('u1', res.pendingOtpToSend!.code, db);
		expect(right.ok).toBe(true);
		if (right.ok) {
			expect(right.prefs.notificationEmail).toBe('work@company.com');
			expect(right.prefs.pendingEmail).toBeNull();
		}
	});
});
