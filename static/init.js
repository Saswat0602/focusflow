try {
	const savedTheme = localStorage.getItem('focusflow_theme');
	document.documentElement.classList.toggle('dark', savedTheme !== 'light');
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
	if (tz) {
		document.cookie =
			'ff_tz=' + encodeURIComponent(tz) + '; path=/; max-age=31536000; SameSite=Lax';
	}
} catch {
	document.documentElement.classList.add('dark');
}

document.addEventListener('click', (event) => {
	const target = event.target;
	if (target instanceof Element && target.closest('[data-offline-retry]')) {
		window.location.reload();
	}
});
