export function playChime(): void {
	if (typeof window === 'undefined') return;
	try {
		const AudioCtx =
			window.AudioContext ||
			(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
		if (!AudioCtx) return;

		const ctx = new AudioCtx();
		const now = ctx.currentTime;
		const notes = [783.99, 1046.5];

		for (let i = 0; i < notes.length; i += 1) {
			const freq = notes[i] ?? 880;
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = 'sine';
			osc.frequency.setValueAtTime(freq, now + i * 0.13);
			gain.gain.setValueAtTime(0.001, now + i * 0.13);
			gain.gain.exponentialRampToValueAtTime(0.065, now + i * 0.13 + 0.02);
			gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.34);
			osc.connect(gain);
			gain.connect(ctx.destination);
			osc.start(now + i * 0.13);
			osc.stop(now + i * 0.13 + 0.36);
		}
	} catch {
		// Ignore autoplay restrictions before user interaction
	}
}
