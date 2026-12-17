<script lang="ts">
	import { getFocusFlowContext } from '#lib/stores/context.ts';

	const { preferences } = getFocusFlowContext();
</script>

<div class="space-y-4">
	<div>
		<h1 class="text-[22px] font-semibold tracking-[-0.02em]">Settings</h1>
		<p class="mt-0.5 text-[13px]" style="color: var(--text-secondary);">
			Preferences, Web Push alerts, verified notification email, and active sessions.
		</p>
	</div>

	<section class="surface-card rounded-xl p-5">
		<h2 class="text-[14px] font-semibold">Current Profile Defaults</h2>
		<dl class="mt-3 space-y-2 text-[13px]">
			<div class="flex justify-between">
				<dt style="color: var(--text-secondary);">Theme</dt>
				<dd class="font-medium capitalize">{preferences.theme}</dd>
			</div>
			<div class="flex justify-between">
				<dt style="color: var(--text-secondary);">Timezone</dt>
				<dd class="font-medium">{preferences.timezone}</dd>
			</div>
			<div class="flex justify-between">
				<dt style="color: var(--text-secondary);">Notification Email</dt>
				<dd class="font-medium">{preferences.notificationEmail}</dd>
			</div>
		</dl>
	</section>
</div>
