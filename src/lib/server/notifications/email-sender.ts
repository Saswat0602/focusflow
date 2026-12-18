import nodemailer, { type Transporter } from 'nodemailer';
import { getServerEnv } from '#lib/server/config/env.ts';
import type { TaskPriority, TaskStatus } from '#lib/domain/task.ts';
import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';
import { buildHttpsUnsubscribeUrl } from './unsubscribe-token.ts';

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter {
	if (!cachedTransporter) {
		const env = getServerEnv();
		cachedTransporter = nodemailer.createTransport({
			host: env.SMTP_HOST,
			port: env.SMTP_PORT,
			secure: env.SMTP_PORT === 465,
			pool: true,
			maxConnections: 3,
			connectionTimeout: 10_000,
			greetingTimeout: 10_000,
			socketTimeout: 12_000,
			auth: {
				user: env.EMAIL_USER,
				pass: env.EMAIL_PASS
			}
		});
	}
	return cachedTransporter;
}

/**
 * Strips CR, LF, and ASCII control characters to prevent SMTP header injection.
 */
export function sanitizeHeaderText(input: string): string {
	let out = '';
	for (let i = 0; i < input.length; i += 1) {
		const code = input.charCodeAt(i);
		if (code >= 32 && code !== 127) {
			out += input[i];
		}
	}
	return out.trim().slice(0, 180);
}

export function escapeHtml(input: string): string {
	return input
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

export interface ReminderEmailParams {
	toEmail: string;
	taskId: string;
	taskTitle: string;
	taskDescription: string;
	priority: TaskPriority;
	status: TaskStatus;
	deadlineAt: Date | null;
	timezone: string;
	appBaseUrl: string;
	overdueLabel?: string | null;
	userId?: string;
	unsubscribeUrl?: string | null;
}

export function buildMailHeaders(
	senderEmail: string,
	unsubscribeUrl?: string | null
): Record<string, string> {
	const cleanSender = sanitizeHeaderText(senderEmail);
	const headers: Record<string, string> = {
		'Auto-Submitted': 'auto-generated',
		'X-Auto-Response-Suppress': 'OOF, AutoReply'
	};

	if (unsubscribeUrl && unsubscribeUrl.startsWith('https://')) {
		headers['List-Unsubscribe'] = `<${unsubscribeUrl}>, <mailto:${cleanSender}?subject=Unsubscribe>`;
		headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
	} else {
		headers['List-Unsubscribe'] = `<mailto:${cleanSender}?subject=Unsubscribe>`;
	}

	return headers;
}

function buildFooterText(settingsUrl: string, unsubscribeUrl?: string | null): string {
	const lines = [
		`\nYou received this email because email reminders are enabled for your FocusFlow account.`,
		`Manage reminders: ${settingsUrl}`
	];
	if (unsubscribeUrl) {
		lines.push(`Unsubscribe: ${unsubscribeUrl}`);
	}
	return lines.join('\n');
}

function buildFooterHtml(settingsUrl: string, unsubscribeUrl?: string | null): string {
	const unsubscribeLink = unsubscribeUrl
		? ` · <a href="${escapeHtml(unsubscribeUrl)}" style="color:#4F46E5;text-decoration:underline;">Unsubscribe</a>`
		: '';
	return `You are receiving this reminder from FocusFlow because email notifications are turned on for this task.
              <br />
              <a href="${escapeHtml(settingsUrl)}" style="color:#4F46E5;text-decoration:underline;">Manage reminder settings</a>${unsubscribeLink}`;
}

export function buildReminderEmailContent(params: ReminderEmailParams): {
	subject: string;
	text: string;
	html: string;
} {
	const cleanTitle = sanitizeHeaderText(params.taskTitle);
	const isTestAlert = params.taskId === 'test-alert';
	const cleanOverdue = params.overdueLabel ? sanitizeHeaderText(params.overdueLabel) : '';
	const subject = isTestAlert
		? `FocusFlow Test Alert`
		: cleanOverdue
			? `Overdue (${cleanOverdue}): ${cleanTitle}`
			: `Reminder: ${cleanTitle}`;
	const deadlineText = params.deadlineAt
		? formatZonedDateTime(params.deadlineAt.toISOString(), params.timezone)
		: isTestAlert
			? 'Verification alert'
			: 'No deadline set';
	const baseUrl = params.appBaseUrl.replace(/\/$/, '');
	const taskUrl = isTestAlert
		? `${baseUrl}/notifications`
		: `${baseUrl}/today?task=${encodeURIComponent(params.taskId)}`;
	const settingsUrl = `${baseUrl}/settings`;
	const unsubscribeUrl = params.unsubscribeUrl ?? null;

	const eyebrowText = isTestAlert
		? 'FocusFlow · Test Notification'
		: cleanOverdue
			? `FocusFlow · Overdue by ${cleanOverdue}`
			: 'FocusFlow · Task Reminder';

	const scheduleLine = isTestAlert
		? 'Delivery check succeeded'
		: cleanOverdue
			? `Due ${deadlineText} (${params.timezone}) · Overdue by ${cleanOverdue}`
			: `Due ${deadlineText} (${params.timezone})`;

	const text = [
		eyebrowText,
		``,
		cleanTitle,
		params.taskDescription ? `\n${params.taskDescription}` : '',
		`\n${scheduleLine}`,
		`\nOpen in FocusFlow: ${taskUrl}`,
		buildFooterText(settingsUrl, unsubscribeUrl)
	]
		.filter(Boolean)
		.join('\n');

	const badgeBg = cleanOverdue ? '#FEF2F2' : '#EEF2FF';
	const badgeColor = cleanOverdue ? '#B91C1C' : '#4338CA';
	const badgeBorder = cleanOverdue ? '#FECACA' : '#C7D2FE';

	const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:32px 16px;background-color:#F4F5F7;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:540px;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="height:4px;background-color:#4F46E5;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 28px 24px 28px;">
              <div style="display:inline-block;padding:4px 10px;border-radius:9999px;background-color:${badgeBg};border:1px solid ${badgeBorder};color:${badgeColor};font-size:11.5px;font-weight:600;letter-spacing:0.03em;margin-bottom:14px;">
                ${escapeHtml(eyebrowText)}
              </div>
              <h1 style="margin:0 0 10px 0;font-size:20px;line-height:1.35;font-weight:600;color:#111827;">
                ${escapeHtml(params.taskTitle)}
              </h1>
              ${
								params.taskDescription
									? `<p style="margin:0 0 18px 0;font-size:14.5px;line-height:1.6;color:#4B5563;">${escapeHtml(params.taskDescription)}</p>`
									: ''
							}
              <div style="padding:12px 14px;background-color:#F9FAFB;border:1px solid #E5E7EB;border-radius:10px;margin-bottom:22px;font-size:13px;line-height:1.5;color:#374151;">
                <strong style="color:#111827;">Schedule:</strong> ${escapeHtml(scheduleLine)}
              </div>
              <a href="${escapeHtml(taskUrl)}" style="display:inline-block;background-color:#4F46E5;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:600;padding:11px 20px;border-radius:9px;">
                ${isTestAlert ? 'View Notification Settings' : 'Open Task'}
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:14px 28px;background-color:#F9FAFB;border-top:1px solid #F3F4F6;font-size:12px;line-height:1.5;color:#6B7280;">
              ${buildFooterHtml(settingsUrl, unsubscribeUrl)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

	return { subject, text, html };
}

export async function sendTaskReminderEmail(
	params: Omit<ReminderEmailParams, 'appBaseUrl'>
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
	try {
		const env = getServerEnv();
		const unsubscribeUrl =
			params.userId && params.taskId !== 'test-alert'
				? buildHttpsUnsubscribeUrl(env.BETTER_AUTH_URL, params.userId, env.BETTER_AUTH_SECRET)
				: null;
		const content = buildReminderEmailContent({
			...params,
			appBaseUrl: env.BETTER_AUTH_URL,
			unsubscribeUrl
		});

		const info = await getTransporter().sendMail({
			from: `FocusFlow <${env.EMAIL_USER}>`,
			replyTo: env.EMAIL_USER,
			to: sanitizeHeaderText(params.toEmail),
			subject: content.subject,
			text: content.text,
			html: content.html,
			headers: buildMailHeaders(env.EMAIL_USER, unsubscribeUrl)
		});

		return { ok: true, messageId: info.messageId };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'SMTP delivery failed'
		};
	}
}

export async function sendVerificationOtpEmail(
	toEmail: string,
	code: string
): Promise<{ ok: true } | { ok: false; error: string }> {
	try {
		const env = getServerEnv();
		const cleanCode = sanitizeHeaderText(code);
		await getTransporter().sendMail({
			from: `FocusFlow <${env.EMAIL_USER}>`,
			replyTo: env.EMAIL_USER,
			to: sanitizeHeaderText(toEmail),
			subject: 'FocusFlow Email Verification Code',
			text: `Your FocusFlow notification email verification code is: ${cleanCode}\n\nThis code expires in 15 minutes.`,
			html: `<div style="font-family:sans-serif;padding:20px;background:#0b0c0f;color:#f3f4f6;"><div style="max-width:420px;margin:0 auto;background:#14161b;border:1px solid #262934;border-radius:14px;padding:20px;"><h2 style="margin:0 0 8px 0;font-size:16px;">Verify your notification email</h2><p style="color:#9ca3af;font-size:13px;">Enter this 6-digit code in FocusFlow Settings (expires in 15 minutes):</p><div style="font-size:26px;font-weight:700;letter-spacing:6px;color:#818cf8;margin:16px 0;">${escapeHtml(cleanCode)}</div></div></div>`,
			headers: {
				'Auto-Submitted': 'auto-generated',
				'X-Auto-Response-Suppress': 'OOF, AutoReply'
			}
		});
		return { ok: true };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Failed to send verification email'
		};
	}
}
