export interface SafeSessionDto {
	id: string;
	userAgent: string | null;
	maskedIp: string | null;
	createdAt: string;
	expiresAt: string;
	isCurrent: boolean;
}

export function maskIpAddress(ip: string | null | undefined): string | null {
	if (!ip) return null;
	const trimmed = ip.trim();
	if (trimmed.includes('.')) {
		const parts = trimmed.split('.');
		if (parts.length === 4) {
			return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
		}
	}
	if (trimmed.includes(':')) {
		const parts = trimmed.split(':').filter(Boolean);
		if (parts.length >= 2) {
			return `${parts.slice(0, 2).join(':')}:****`;
		}
	}
	return 'masked';
}

export function sanitizeSessionList(
	sessions: Array<{
		id: string;
		userAgent?: string | null;
		ipAddress?: string | null;
		createdAt: Date | string;
		expiresAt: Date | string;
	}>,
	currentSessionId: string
): SafeSessionDto[] {
	return sessions.map((s) => ({
		id: s.id,
		userAgent: s.userAgent ?? null,
		maskedIp: maskIpAddress(s.ipAddress),
		createdAt: new Date(s.createdAt).toISOString(),
		expiresAt: new Date(s.expiresAt).toISOString(),
		isCurrent: s.id === currentSessionId
	}));
}
