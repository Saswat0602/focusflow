<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
</script>

<div class="flex min-h-screen items-center justify-center px-4 py-10">
	<div class="surface-card w-full max-w-[400px] rounded-2xl p-6 text-center sm:p-8">
		<img src={favicon} alt="FocusFlow icon" class="mx-auto mb-4 h-12 w-12 rounded-xl shadow-md" />
		<h1 class="text-[20px] font-semibold tracking-[-0.02em]">You are offline</h1>
		<p class="mt-2 text-[13px] leading-relaxed" style="color: var(--text-secondary);">
			FocusFlow cannot reach the server right now. Check your internet connection and retry to sync
			your tasks and reminders.
		</p>
		<button
			type="button"
			onclick={() => window.location.reload()}
			class="mt-6 w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-[13.5px] font-medium text-white transition-colors hover:bg-indigo-500"
		>
			Retry Connection
		</button>
	</div>
</div>
