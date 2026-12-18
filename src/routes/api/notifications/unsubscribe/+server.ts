import type { RequestHandler } from './$types';
import { getServerEnv } from '#lib/server/config/env.ts';
import { escapeHtml } from '#lib/server/notifications/email-sender.ts';
import { verifyUnsubscribeToken } from '#lib/server/notifications/unsubscribe-token.ts';
import { disableEmailRemindersForUser } from '#lib/server/preferences/preferences-repository.ts';

function renderHtmlPage(title: string, bodyHtml: string, status = 200): Response {
	const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} · FocusFlow</title>
</head>
<body style="margin:0;padding:48px 16px;background:#F4F5F7;color:#111827;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <main style="max-width:440px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7EB;border-radius:14px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.35;">${escapeHtml(title)}</h1>
    ${bodyHtml}
  </main>
</body>
</html>`;

	return new Response(html, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'private, no-store'
		}
	});
}

function getSettingsUrl(): string {
	return `${getServerEnv().BETTER_AUTH_URL.replace(/\/+$/, '')}/settings`;
}

/**
 * Renders a confirmation form on GET so automated link scanners never accidentally unsubscribe users.
 */
export const GET: RequestHandler = async ({ url }) => {
	const env = getServerEnv();
	const token = url.searchParams.get('token');
	const userId = verifyUnsubscribeToken(token, env.BETTER_AUTH_SECRET);

	if (!userId || !token) {
		return renderHtmlPage(
			'Invalid unsubscribe link',
			`<p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#4B5563;">This unsubscribe link is invalid or malformed. You can manage email reminders anytime in FocusFlow Settings.</p>
<a href="${escapeHtml(getSettingsUrl())}" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:600;padding:10px 18px;border-radius:9px;">Open Settings</a>`,
			400
		);
	}

	const actionUrl = `/api/notifications/unsubscribe?token=${encodeURIComponent(token)}`;
	return renderHtmlPage(
		'Unsubscribe from email reminders',
		`<p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#4B5563;">Click below to stop receiving FocusFlow task reminder emails. You can turn them back on anytime in Settings.</p>
<form method="POST" action="${escapeHtml(actionUrl)}">
  <button type="submit" style="cursor:pointer;background:#4F46E5;color:#FFFFFF;border:0;font-size:13.5px;font-weight:600;padding:10px 18px;border-radius:9px;">Confirm Unsubscribe</button>
</form>`
	);
};

/**
 * Handles both RFC 8058 one-click POST requests from Gmail and manual form submissions.
 */
export const POST: RequestHandler = async ({ url }) => {
	const env = getServerEnv();
	const token = url.searchParams.get('token');
	const userId = verifyUnsubscribeToken(token, env.BETTER_AUTH_SECRET);

	if (!userId) {
		return new Response(JSON.stringify({ error: 'Invalid unsubscribe token' }), {
			status: 400,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	await disableEmailRemindersForUser(userId);

	return renderHtmlPage(
		'Email reminders turned off',
		`<p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#4B5563;">You have been unsubscribed from FocusFlow task reminder emails. You can re-enable them anytime in Settings.</p>
<a href="${escapeHtml(getSettingsUrl())}" style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;font-size:13.5px;font-weight:600;padding:10px 18px;border-radius:9px;">Open Settings</a>`
	);
};
