import { describe, expect, it } from 'vitest';
import {
	buildMailHeaders,
	buildReminderEmailContent,
	escapeHtml,
	sanitizeHeaderText
} from './email-sender.ts';
import {
	buildHttpsUnsubscribeUrl,
	createUnsubscribeToken,
	verifyUnsubscribeToken
} from './unsubscribe-token.ts';

describe('email-sender sanitization and templates', () => {
	it('strips CRLF and control characters from email subjects to prevent header injection', () => {
		const dirty = 'Meeting\r\nBcc: attacker@evil.com\nSubject: Hijacked';
		const clean = sanitizeHeaderText(dirty);
		expect(clean).not.toMatch(/[\r\n]/);
		expect(clean).toBe('MeetingBcc: attacker@evil.comSubject: Hijacked');
	});

	it('escapes HTML tags and attributes inside reminder email bodies', () => {
		const content = buildReminderEmailContent({
			toEmail: 'user@example.com',
			taskId: '11111111-1111-4111-8111-111111111111',
			taskTitle: '<script>alert(1)</script> Review',
			taskDescription: 'Check "quoted" & <img src=x onerror=alert(2)>',
			priority: 'urgent',
			status: 'in_progress',
			deadlineAt: new Date('2026-12-17T12:00:00.000Z'),
			timezone: 'Asia/Kolkata',
			appBaseUrl: 'https://focusflow.vercel.app'
		});

		expect(content.html).not.toContain('<script>');
		expect(content.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(content.html).toContain('&lt;img src=x onerror=alert(2)&gt;');
		expect(content.html).not.toContain('Priority:');
		expect(content.html).not.toContain('URGENT');
		expect(escapeHtml(`'test'`)).toBe('&#39;test&#39;');
	});

	it('formats overdue reminder subjects and badges cleanly', () => {
		const content = buildReminderEmailContent({
			toEmail: 'user@example.com',
			taskId: 'task-123',
			taskTitle: 'Submit invoice',
			taskDescription: 'Send PDF to finance',
			priority: 'high',
			status: 'not_started',
			deadlineAt: new Date('2026-12-17T10:00:00.000Z'),
			timezone: 'Asia/Kolkata',
			appBaseUrl: 'https://focusflow.vercel.app',
			overdueLabel: '6h'
		});

		expect(content.subject).toBe('Overdue (6h): Submit invoice');
		expect(content.html).toContain('Overdue by 6h');
		expect(content.html).toContain('Send PDF to finance');
		expect(content.text).toContain('Overdue by 6h');
	});

	it('includes settings and unsubscribe links in reminder content and headers', () => {
		const unsubscribeUrl = 'https://focusflow.vercel.app/api/notifications/unsubscribe?token=abc';
		const content = buildReminderEmailContent({
			toEmail: 'user@gmail.com',
			taskId: 'task-456',
			taskTitle: 'Pay rent',
			taskDescription: '',
			priority: 'medium',
			status: 'not_started',
			deadlineAt: null,
			timezone: 'Asia/Kolkata',
			appBaseUrl: 'https://focusflow.vercel.app',
			unsubscribeUrl
		});

		expect(content.html).toContain('https://focusflow.vercel.app/settings');
		expect(content.html).toContain(unsubscribeUrl);
		expect(content.text).toContain('Manage reminders: https://focusflow.vercel.app/settings');
		expect(content.text).toContain(`Unsubscribe: ${unsubscribeUrl}`);

		const httpsHeaders = buildMailHeaders('sender@gmail.com', unsubscribeUrl);
		expect(httpsHeaders['Auto-Submitted']).toBe('auto-generated');
		expect(httpsHeaders['List-Unsubscribe']).toContain(`<${unsubscribeUrl}>`);
		expect(httpsHeaders['List-Unsubscribe']).toContain('<mailto:sender@gmail.com?subject=Unsubscribe>');
		expect(httpsHeaders['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

		const localHeaders = buildMailHeaders('sender@gmail.com', null);
		expect(localHeaders['List-Unsubscribe']).toBe('<mailto:sender@gmail.com?subject=Unsubscribe>');
		expect(localHeaders['List-Unsubscribe-Post']).toBeUndefined();
	});

	it('signs and verifies unsubscribe tokens and only generates HTTPS URLs', () => {
		const secret = 'x'.repeat(32);
		const token = createUnsubscribeToken('user-123', secret);
		expect(verifyUnsubscribeToken(token, secret)).toBe('user-123');
		expect(verifyUnsubscribeToken(`${token}tampered`, secret)).toBeNull();
		expect(verifyUnsubscribeToken(token, 'y'.repeat(32))).toBeNull();
		expect(verifyUnsubscribeToken(null, secret)).toBeNull();

		expect(buildHttpsUnsubscribeUrl('http://localhost:5173', 'user-123', secret)).toBeNull();
		expect(buildHttpsUnsubscribeUrl('https://focusflow.vercel.app', 'user-123', secret)).toMatch(
			/^https:\/\/focusflow\.vercel\.app\/api\/notifications\/unsubscribe\?token=/
		);
	});
});
