import nodemailer, { type Transporter } from 'nodemailer';
import { getServerEnv } from '#lib/server/config/env.ts';
import type { TaskPriority, TaskStatus } from '#lib/domain/task.ts';
import { formatZonedDateTime } from '#lib/domain/local-datetime.ts';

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
}

export function buildReminderEmailContent(params: ReminderEmailParams): {
	subject: string;
	text: string;
	html: string;
} {
	const cleanTitle = sanitizeHeaderText(params.taskTitle);
	const isTestAlert = params.taskId === 'test-alert';
	const subject = isTestAlert
		? `FocusFlow Test Alert: ${cleanTitle}`
		: `FocusFlow Reminder: ${cleanTitle}`;
	const deadlineText = params.deadlineAt
		? formatZonedDateTime(params.deadlineAt.toISOString(), params.timezone)
		: isTestAlert
			? 'Immediate verification alert'
			: 'No deadline set';
	const baseUrl = params.appBaseUrl.replace(/\/$/, '');
	const taskUrl = isTestAlert
		? `${baseUrl}/notifications`
		: `${baseUrl}/today?task=${encodeURIComponent(params.taskId)}`;

	const statusLabel =
		params.status === 'not_started'
			? 'Not Started'
			: params.status === 'in_progress'
				? 'In Progress'
				: params.status === 'paused'
					? 'Paused'
					: 'Completed';

	const text = [
		`FocusFlow Reminder`,
		``,
		`Task: ${cleanTitle}`,
		`Priority: ${params.priority.toUpperCase()}`,
		`Status: ${statusLabel}`,
		`Deadline (${params.timezone}): ${deadlineText}`,
		params.taskDescription ? `\nNotes:\n${params.taskDescription}` : '',
		`\nOpen task: ${taskUrl}`
	]
		.filter(Boolean)
		.join('\n');

	const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background-color:#0b0c0f;color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#14161b;border:1px solid #262934;border-radius:16px;padding:24px;">
    <div style="font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#818cf8;margin-bottom:8px;">
      FocusFlow Reminder
    </div>
    <h1 style="margin:0 0 12px 0;font-size:19px;line-height:1.35;color:#f9fafb;">
      ${escapeHtml(params.taskTitle)}
    </h1>
    ${
			params.taskDescription
				? `<p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#9ca3af;">${escapeHtml(params.taskDescription)}</p>`
				: ''
		}
    <div style="background:#1c1f26;border-radius:10px;padding:12px 14px;margin-bottom:20px;font-size:13px;color:#d1d5db;">
      <div style="margin-bottom:6px;"><strong>Priority:</strong> ${escapeHtml(params.priority.toUpperCase())}</div>
      <div style="margin-bottom:6px;"><strong>Status:</strong> ${escapeHtml(statusLabel)}</div>
      <div><strong>Deadline (${escapeHtml(params.timezone)}):</strong> ${escapeHtml(deadlineText)}</div>
    </div>
    <a href="${escapeHtml(taskUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:13.5px;font-weight:600;padding:10px 18px;border-radius:10px;">
      Open in FocusFlow
    </a>
  </div>
</body>
</html>`;

	return { subject, text, html };
}

export async function sendTaskReminderEmail(
	params: Omit<ReminderEmailParams, 'appBaseUrl'>
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
	try {
		const env = getServerEnv();
		const content = buildReminderEmailContent({
			...params,
			appBaseUrl: env.BETTER_AUTH_URL
		});

		const info = await getTransporter().sendMail({
			from: `FocusFlow <${env.EMAIL_USER}>`,
			to: sanitizeHeaderText(params.toEmail),
			subject: content.subject,
			text: content.text,
			html: content.html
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
			to: sanitizeHeaderText(toEmail),
			subject: 'FocusFlow Email Verification Code',
			text: `Your FocusFlow notification email verification code is: ${cleanCode}\n\nThis code expires in 15 minutes.`,
			html: `<div style="font-family:sans-serif;padding:20px;background:#0b0c0f;color:#f3f4f6;"><div style="max-width:420px;margin:0 auto;background:#14161b;border:1px solid #262934;border-radius:14px;padding:20px;"><h2 style="margin:0 0 8px 0;font-size:16px;">Verify your notification email</h2><p style="color:#9ca3af;font-size:13px;">Enter this 6-digit code in FocusFlow Settings (expires in 15 minutes):</p><div style="font-size:26px;font-weight:700;letter-spacing:6px;color:#818cf8;margin:16px 0;">${escapeHtml(cleanCode)}</div></div></div>`
		});
		return { ok: true };
	} catch (err) {
		return {
			ok: false,
			error: err instanceof Error ? err.message : 'Failed to send verification email'
		};
	}
}
