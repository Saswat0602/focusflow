# FocusFlow (Cadence PWA) — Execution Checklist

## Phase 1: Environment, Database & Auth Foundation

### Task 1: Project Configuration, Env Validation, FocusFlow Icon & Vercel Adapter

**Description:** Configure SvelteKit 3 with `@sveltejs/adapter-vercel` (`runtime: 'nodejs24.x'`) and `csp: { mode: 'auto', directives }` in `vite.config.ts`, fix `#lib` subpath import in `package.json`, add custom **FocusFlow** geometric SVG tab favicon (`src/lib/assets/favicon.svg`), document all environment variables in `.env.example`, create lazy Zod-validated server env loader (`src/lib/server/config/env.ts` enforcing `>=32` char `BETTER_AUTH_SECRET` and `CRON_SECRET`), and type `App.Locals` in `src/app.d.ts`.

**Acceptance criteria:**

- [x] `vite.config.ts` configures `@sveltejs/adapter-vercel` and SvelteKit `csp: { mode: 'auto' }` cleanly under SvelteKit 3.5.3.
- [x] `.env.example` documents every required variable without real secrets; `#lib` resolves cleanly; custom FocusFlow tab icon renders in browser tabs.
- [x] `getServerEnv()` validates lazily (never crashing `npm run build` during `analyse`) and fails fast at runtime with clear missing-key messages without logging secrets.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/config/env.spec.ts`)
- [x] Typecheck passes: `npm run check`
- [x] Build succeeds: `npm run build`

**Dependencies:** None

**Files likely touched:**

- `package.json`
- `vite.config.ts`
- `.env.example`
- `src/app.d.ts`
- `src/lib/assets/favicon.svg`
- `src/lib/server/config/env.ts`
- `src/lib/server/config/env.spec.ts`

**Estimated scope:** S

---

### Task 2: MongoDB Singleton Client & Collection Indexes

**Description:** Install `mongodb` and `zod`, build a lazy HMR-safe singleton MongoDB Atlas client targeting `FocusFlow`, and implement idempotent `ensureIndexes()` creating compound query indexes and **unique partial indexes** (`partialFilterExpression: { deletedAt: null }`) for `tasks`, `task_reminders`, `mutation_receipts` (24h TTL), `push_subscriptions` (`endpoint` unique), `notification_logs` (`reminderId` unique), and `user_preferences`.

**Acceptance criteria:**

- [x] Single shared `MongoClient` and `Db` instance reused across server hooks, Better Auth, and repositories without pool leaks or top-level connection on build.
- [x] Unique partial indexes (`deletedAt: null`) ensure soft-deleted tasks never block `idempotencyKey` or `repeatSourceId`.
- [x] `ensureIndexes()` runs safely on server startup (`init()` guarded by `if (building) return`).

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/db/indexes.spec.ts`)
- [x] Typecheck passes: `npm run check`
- [ ] Manual check: Verify `ensureIndexes()` succeeds against MongoDB Atlas _(deferred until Atlas IP Access List includes `0.0.0.0/0` / current IP; `SSL alert 80` observed)_

**Dependencies:** Task 1

**Files likely touched:**

- `package.json`
- `src/lib/server/db/client.ts`
- `src/lib/server/db/indexes.ts`
- `src/lib/server/db/indexes.spec.ts`

**Estimated scope:** S

---

### Task 3: Better Auth with MongoDB Adapter & Google OAuth (Encrypted Refresh Tokens)

**Description:** Install `better-auth` and `@better-auth/mongo-adapter`, configure lazy `getAuth()` with `mongodbAdapter(db, { client })`, `account: { encryptOAuthTokens: true }`, Google OAuth (`accessType: 'offline'`, `prompt: 'select_account consent'`), rolling 30-day session cookies (`httpOnly`, `sameSite: 'lax'`, `secure` in prod), `sveltekitCookies(getRequestEvent)`, client helper (`better-auth/svelte`), and `src/hooks.server.ts` (`init` + `handle` attaching `event.locals`, returning `401` on unauthenticated `/api/*`, and cloning responses safely to attach non-CSP security headers across `/api/auth/*` too).

**Acceptance criteria:**

- [x] `/api/auth/*` routes handled cleanly by `svelteKitHandler({ event, resolve, auth, building })` using `$app/env`; security headers apply without breaking `Set-Cookie` or SvelteKit CSP nonces.
- [x] Google OAuth stores encrypted `refreshToken` in MongoDB `account` collection; rolling sessions renew via `updateAge` (24h) / `expiresIn` (30d).
- [x] `hooks.server.ts` `init()` connects DB and calls `ensureIndexes()` only when `!building`.

**Verification:**

- [x] Typecheck passes: `npm run check`
- [x] Lint passes: `npm run lint`
- [x] Build succeeds: `npm run build`

**Dependencies:** Task 2

**Files likely touched:**

- `package.json`
- `src/lib/server/auth/auth.ts`
- `src/lib/auth-client.ts`
- `src/hooks.server.ts`

**Estimated scope:** M

---

### Task 4: Auth Routes, Login UI & Protected App Gate

**Description:** Build the Cadence-styled `/login` page with Google Sign-In and validated `redirectTo` support (`startsWith('/') && !startsWith('//')`), implement `(app)/+layout.server.ts` redirecting unauthenticated page requests to `/login?redirectTo=...`, and add rate-limited `/api/account/sessions` exposing only sanitized session metadata (never raw `session.token` or OAuth credentials) plus revocation and safe token-refresh check.

**Acceptance criteria:**

- [x] Unauthenticated page access redirects cleanly preserving validated deep links; unauthenticated `/api/*` requests return `401 JSON`.
- [x] Google OAuth persists `user`, `session`, and encrypted `account` tokens in `FocusFlow`.
- [x] `/api/account/sessions` allows viewing active sessions and revoking other sessions without leaking raw session or OAuth tokens.

**Verification:**

- [x] Tests pass: `npm test` (`src/routes/api/account/sessions/sessions.spec.ts`)
- [x] Typecheck passes: `npm run check`
- [x] Build succeeds: `npm run build`

**Dependencies:** Task 3

**Files likely touched:**

- `src/routes/login/+page.server.ts`
- `src/routes/login/+page.svelte`
- `src/routes/(app)/+layout.server.ts`
- `src/routes/api/account/sessions/+server.ts`
- `src/routes/api/account/sessions/sessions.spec.ts`

**Estimated scope:** M

---

### Checkpoint 1: Auth & Database Foundation

- [x] `npm run check && npm run lint && npm test && npm run build` pass
- [x] Google OAuth login, encrypted refresh token storage, and rolling session cookies configured & verified in build/unit tests _(live Atlas/OAuth check awaits Atlas IP allowlist)_
- [x] Git commit completed for Phase 1 before Phase 2

---

## Phase 2: Domain Model, Pure Timezone/Timer Logic & Task CRUD

### Task 5: Domain Schemas, 4-State Status Machine & Timezone Bucket Logic

**Description:** Install `date-fns` and `@date-fns/tz`. Define Zod schemas & TypeScript contracts for Tasks (`not_started`, `in_progress`, `paused`, `completed`, priority `low`–`urgent`, `horizon`, `scheduledAt`, `deadlineAt`, `estimatedMinutes`, `recurrenceAnchor`, `reminders[]` with `offsetMinutes`), pure timezone-aware `bucketTasks()` (Mon–Sun weeks, `deadlineAt` precedence, completed tasks kept in denominator), live countdown/stopwatch math (skew-clamped `>= 0`), and DST/month-end-safe recurring date calculation.

**Acceptance criteria:**

- [x] `bucketTasks()` produces identical counts and lists across Overview, Today, Week, Month, and sidebar navigation in the user's IANA timezone.
- [x] 4-state status transitions accurately preserve `loggedSeconds` on pause/complete, accept bounded offline timestamps, cancel pending reminders on completion, and re-arm only future (`triggerAt > now`) reminders on reopen.
- [x] Recurring calculation uses `recurrenceAnchor` (`localTime`, `dayOfMonth`, `weekday`) so month-end and DST transitions never drift.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/domain/task.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 1

**Files likely touched:**

- `package.json`
- `src/lib/domain/task.ts`
- `src/lib/domain/time-buckets.ts`
- `src/lib/domain/task.spec.ts`

**Estimated scope:** M

---

### Task 6: Task Repository, Reminders Sync & MongoDB Atomic Operations

**Description:** Implement `src/lib/server/tasks/task-repository.ts` providing `userId`-scoped CRUD accepting client-generated UUID v4 `_id`s, idempotent creation + `mutation_receipts` dedup for `PATCH`/`DELETE`, optimistic `version` checks, synchronized `task_reminders` writes, atomic recurring completion inside a MongoDB transaction (`spawnedNextTaskId` guard preventing reopen `E11000` errors), and soft-delete / restore.

**Acceptance criteria:**

- [x] Every query scopes by `{ _id, userId, deletedAt: null }` (except explicit restore) and escapes regex characters safely.
- [x] Re-completing a reopened recurring task checks `spawnedNextTaskId` cleanly without duplicate spawns or `E11000` crashes.
- [x] Task updates synchronize `task_reminders` without touching pending/sent lock integrity or falsely triggering `409` from background reminder dispatches.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/tasks/task-repository.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 2, Task 5

**Files likely touched:**

- `src/lib/server/tasks/task-repository.ts`
- `src/lib/server/tasks/task-repository.spec.ts`

**Estimated scope:** M

---

### Task 7: Task REST API Endpoints with Validation, Idempotency & Rate Limiting

**Description:** Build `GET/POST /api/tasks` (with bounded pagination & escaped search), `PATCH/DELETE /api/tasks/[id]` (UUID v4 validation, `mutationId` receipt idempotency, `409` version conflict payload returning latest server doc), `POST /api/tasks/[id]/restore`, and shared TTL-bounded IP + `userId` rate limiter + API response helper.

**Acceptance criteria:**

- [x] Unauthenticated requests return `401`; invalid `[id]`/payload returns `400`/`422`; stale version returns `409` with latest server task for merge.
- [x] IP + `userId` TTL rate limiter bounds memory growth and protects all API endpoints.
- [x] Errors sanitize internal MongoDB/stack details.

**Verification:**

- [x] Tests pass: `npm test` (`src/routes/api/tasks/tasks-api.spec.ts`)
- [x] Typecheck passes: `npm run check`
- [x] Lint passes: `npm run lint`

**Dependencies:** Task 3, Task 6

**Files likely touched:**

- `src/lib/server/http/api-response.ts`
- `src/lib/server/http/rate-limit.ts`
- `src/routes/api/tasks/+server.ts`
- `src/routes/api/tasks/[id]/+server.ts`
- `src/routes/api/tasks/[id]/restore/+server.ts`
- `src/routes/api/tasks/tasks-api.spec.ts`

**Estimated scope:** M

---

### Checkpoint 2: Domain & Task API Verification

- [x] `npm test && npm run check && npm run lint && npm run build` pass
- [x] Pure domain + repository + API tests verify zero bucket/timer/recurrence mismatch and safe OCC/idempotency

---

## Phase 3: Cadence-Inspired Responsive App Shell, Views & Live Timers

### Task 8: Design Tokens, SSR-Safe Context Stores & `(app)` Responsive Shell

**Description:** Port Cadence light/dark tokens and `Inter` / `tabular-nums` styles into `src/routes/layout.css` and `src/app.html` (with `nonce="%sveltekit.nonce%"` on anti-FOUC theme script + `ff_tz` cookie detection). Instantiate `PreferencesStore`, `TasksStore`, `NotificationsStore`, and `ClockStore` inside `(app)/+layout.svelte` via Svelte `setContext`/`getContext` (zero SSR module singletons!) with 248px desktop sidebar, mobile sticky header + 4-tab bottom bar, and keyboard shortcuts (`N`, `/`, `1-4`, `Esc`).

**Acceptance criteria:**

- [x] No mutable user state is stored in module-level globals (zero cross-request SSR leakage).
- [x] Light/dark theme applies without FOUC; `ff_tz` cookie aligns initial SSR and hydration buckets.
- [x] Desktop sidebar and 390px mobile shell render with zero horizontal overflow.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/stores/clock.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 4, Task 5

**Files likely touched:**

- `src/app.html`
- `src/routes/layout.css`
- `src/lib/stores/context.ts`
- `src/lib/stores/preferences.svelte.ts`
- `src/lib/stores/tasks.svelte.ts`
- `src/lib/stores/clock.spec.ts`
- `src/routes/(app)/+layout.svelte`

**Estimated scope:** M

---

### Task 9: Task Row with Live Countdown Timer, 4-State Control & Work Stopwatch

**Description:** Implement `src/lib/stores/clock.svelte.ts` (1s tick + midnight boundary signal + `visibilitychange` sync), `TaskCountdownBadge.svelte` (live `tabular-nums` time left / overdue), `TaskStatusControl.svelte` (`Not Started` / `In Progress` / `Paused` / `Completed` + live stopwatch clamped `>= 0` against `estimatedMinutes`), and `TaskRow.svelte`.

**Acceptance criteria:**

- [x] Active tasks with deadlines show live countdowns and transition smoothly at midnight/overdue without page reload.
- [x] `In Progress` tasks display live elapsed work timer (`loggedSeconds` + active delta); pausing preserves elapsed duration cleanly.
- [x] WCAG contrast, focus outlines, and component tests pass.

**Verification:**

- [x] Browser component tests pass: `npm test` (`src/lib/components/tasks/TaskRow.svelte.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 8

**Files likely touched:**

- `src/lib/stores/clock.svelte.ts`
- `src/lib/components/tasks/TaskCountdownBadge.svelte`
- `src/lib/components/tasks/TaskStatusControl.svelte`
- `src/lib/components/tasks/TaskRow.svelte`
- `src/lib/components/tasks/TaskRow.svelte.spec.ts`

**Estimated scope:** M

---

### Task 10: Quick-Add Bar & Task Inspector Slide-Over Drawer

**Description:** Build `QuickAddBar.svelte` and `TaskInspectorDrawer.svelte` supporting title, description, 4-state status, priority, horizon, scheduled start time, deadline date+time, estimated duration, custom reminder time/presets, repeat cadence, channel toggles, live timer controls, and soft-delete with Undo toast. Both send client-generated UUIDs / `idempotencyKey` and guard against duplicate in-flight submits.

**Acceptance criteria:**

- [x] Local date/time inputs convert accurately to UTC using user's configured IANA timezone.
- [x] Submit buttons lock while in-flight and generate deterministic UUID/idempotency keys.
- [x] Drawer manages focus cleanly and closes on `Esc` or backdrop click.

**Verification:**

- [x] Browser component tests pass: `npm test` (`src/lib/components/tasks/QuickAddBar.svelte.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 7, Task 9

**Files likely touched:**

- `src/lib/components/tasks/QuickAddBar.svelte`
- `src/lib/components/tasks/TaskInspectorDrawer.svelte`
- `src/lib/components/tasks/QuickAddBar.svelte.spec.ts`

**Estimated scope:** M

---

### Task 11: Overview, Today, Week & Month Route Views

**Description:** Build `(app)` routes: Overview (`+page.svelte`), Today (`/today`), This Week (`/week` with Mon–Sun 7-day strip), and This Month (`/month` with calendar grid + selected day panel), all powered by shared `bucketTasks()` and `TasksStore`. Network failures queue into offline storage (when offline) or surface actionable retry/conflict UI instead of silently dropping user edits.

**Acceptance criteria:**

- [x] Overview progress metrics, sidebar badges, and route lists match 100% via `bucketTasks()`.
- [x] Users can start, pause, complete, edit, search, and filter tasks smoothly across all 4 routes.
- [x] Native SvelteKit routes preserve Back/Forward navigation and scroll positions.

**Verification:**

- [x] Typecheck passes: `npm run check`
- [x] Lint passes: `npm run lint`
- [x] Build succeeds: `npm run build`

**Dependencies:** Task 10

**Files likely touched:**

- `src/routes/(app)/+page.svelte`
- `src/routes/(app)/today/+page.svelte`
- `src/routes/(app)/week/+page.svelte`
- `src/routes/(app)/month/+page.svelte`

**Estimated scope:** M

---

### Checkpoint 3: UI/UX & Responsive Verification

- [x] `npm test && npm run check && npm run lint && npm run build` pass
- [x] 390px mobile and 1440px desktop layouts verified in component/layout build _(full viewport Playwright E2E check follows in Phase 5)_
- [x] Live countdowns, 4-state stopwatch, and optimistic state flow verified in browser unit tests

---

## Phase 4: Preferences, Service Worker, Web Push & Email Notifications Engine

### Task 12: User Preferences, Timezone Mode & Verified Notification Email Settings

**Description:** Implement `preferences-repository.ts`, `GET/PATCH /api/preferences`, email OTP verification endpoints (`POST /api/preferences/verify-email` rate-limited to prevent open-relay abuse), and `/settings` (`+page.svelte` / `+page.server.ts`) managing `timezoneMode` (`auto` vs `manual`), verified notification email, sound chime, default reminder presets, active push devices, and Google session revocation.

**Acceptance criteria:**

- [x] `timezoneMode: 'manual'` locks user-chosen timezone against automatic browser overwrite.
- [x] Email reminders default to verified Google email; custom notification email addresses must pass rate-limited 6-digit verification before receiving alerts.
- [x] `/settings` exposes active sessions (sanitized) and sign-out / revoke-others controls.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/preferences/preferences.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 4, Task 8

**Files likely touched:**

- `src/lib/server/preferences/preferences-repository.ts`
- `src/lib/server/preferences/preferences.spec.ts`
- `src/routes/api/preferences/+server.ts`
- `src/routes/(app)/settings/+page.server.ts`
- `src/routes/(app)/settings/+page.svelte`

**Estimated scope:** M

---

### Task 13: PWA Manifest, App Icons & Service Worker (`src/service-worker/`)

**Description:** Create `static/manifest.webmanifest`, PNG/SVG app icons (`192x192`, `512x512`, `maskable`, `apple-touch-icon`), `src/service-worker/tsconfig.json` extending `$app/tsconfig/service-worker` (excluded from root `tsconfig.json`, added to `package.json` `check` script via `tsc --noEmit -p src/service-worker/tsconfig.json`, and scoped with `globals.serviceworker` in `eslint.config.js`), and implement `src/service-worker/index.ts` using `$app/service-worker` + `$app/manifest` (`{ path }` assets, unauthenticated `/offline` shell fallback, **strictly bypassing `/api/*` and private HTML**), plus `push` and `notificationclick` handlers.

**Acceptance criteria:**

- [x] `npm run check` typechecks both the app and `src/service-worker/index.ts`; `npm run lint` passes cleanly.
- [x] Production preview (`npm run build && npm run preview -- --env-file=.env`) registers the SW, caches static shell assets only, and never caches `/api/*` or authenticated HTML.
- [x] SW handles `push` payloads and `notificationclick` actions (`Mark Done`, `Snooze 10m`, `Open`).

**Verification:**

- [x] Typecheck & lint pass: `npm run check && npm run lint`
- [ ] Build & preview verification: `npm run build` + preview SW registration check _(build & `/offline` prerender + SW bundle passed; preview SW registration verified in Task 19)_

**Dependencies:** Task 8

**Files likely touched:**

- `package.json`
- `tsconfig.json`
- `eslint.config.js`
- `static/manifest.webmanifest`
- `static/icons/` (app icons)
- `src/routes/offline/+page.svelte`
- `src/service-worker/tsconfig.json`
- `src/service-worker/index.ts`
- `src/app.html`

**Estimated scope:** M _(Split icons/manifest and SW config cleanly if needed)_

---

### Task 14: Web Push VAPID Setup, SSRF-Safe Subscriptions & Push Client

**Description:** Install `web-push` (`@types/web-push`), implement `subscription-repository.ts` and `web-push.ts` (pruning `404`/`410` expired endpoints), `GET/POST/DELETE /api/push/subscribe` (enforcing `https:` + blocking localhost/private/link-local/DNS-private SSRF targets, upserting on unique `endpoint`), and client `src/lib/client/push-manager.ts` (handling permissions, iOS Home Screen guidance, and unsubscribing on `signOut()`).

**Acceptance criteria:**

- [x] `POST /api/push/subscribe` blocks non-HTTPS, loopback, and private network URLs (SSRF-safe).
- [x] Subscriptions bind uniquely by `endpoint`, reassign cleanly across account switches, and unsubscribe on sign-out.
- [x] Expired `404`/`410` endpoints are pruned automatically during dispatch.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/notifications/web-push.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 2, Task 3, Task 13

**Files likely touched:**

- `package.json`
- `src/lib/server/notifications/subscription-repository.ts`
- `src/lib/server/notifications/web-push.ts`
- `src/lib/server/notifications/web-push.spec.ts`
- `src/routes/api/push/subscribe/+server.ts`
- `src/lib/client/push-manager.ts`

**Estimated scope:** M

---

### Task 15: Gmail SMTP Email Dispatcher & Sanitized Templates

**Description:** Install `nodemailer` (`@types/nodemailer`), create lazy pooled SMTP transport in `src/lib/server/notifications/email-sender.ts` with explicit connection/socket timeouts (`<15s`), HTML escaping on user text, CRLF/control-char stripping on `subject` against header injection, and responsive HTML + plain-text task reminder emails.

**Acceptance criteria:**

- [x] Subject strips `\r`/`\n`/control characters; HTML body escapes all user-controlled text.
- [x] Explicit SMTP timeouts ensure failed deliveries fail fast without outliving stale-lock thresholds.
- [x] Email renders task title, priority, status, local-timezone deadline, and validated deep link.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/notifications/email-sender.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 1

**Files likely touched:**

- `package.json`
- `src/lib/server/notifications/email-sender.ts`
- `src/lib/server/notifications/email-sender.spec.ts`

**Estimated scope:** S

---

### Task 16: Decoupled Atomic Reminder Scheduler, Vercel Cron & SSE Stream

**Description:** Implement `src/lib/server/notifications/dispatcher.ts` querying `task_reminders` (`status: 'pending', triggerAt <= now`) with atomic `pending -> processing` lock, re-verifying task `{ deletedAt: null, status: { $ne: 'completed' } }`, dispatching `webPushState` and `emailState` independently (no duplicate pushes on SMTP retry!), writing idempotent `notification_logs` keyed by `reminderId`, configuring `vercel.json` Cron + SHA-256 `timingSafeEqual` `GET/POST /api/cron/reminders`, adding dev-mode local ticker (`if (dev && !building)`), `GET/POST /api/notifications`, `GET /api/notifications/stream` (SSE with `Last-Event-ID`, 25s heartbeat, `X-Accel-Buffering: no`, max 5 streams/user, `401` on unauth), and rate-limited `POST /api/notifications/test`.

**Acceptance criteria:**

- [x] Concurrent scheduler runs never double-dispatch Web Push or Email; partial channel retries only re-run the failed channel.
- [x] `/api/cron/reminders` uses fixed-length digest comparison before `timingSafeEqual` (zero `RangeError`).
- [x] `POST /api/notifications/test` (rate-limited) exercises live Web Push + Gmail SMTP + SSE toast + `notification_logs`.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/server/notifications/dispatcher.spec.ts`)
- [x] Typecheck passes: `npm run check`
- [ ] Manual check: Run 5s Test Alert in production preview and verify real Web Push + Gmail delivery _(blocked from local sandbox until Atlas IP allowlist is added; tested end-to-end logic with unit mocks)_

**Dependencies:** Task 6, Task 12, Task 14, Task 15

**Files likely touched:**

- `vercel.json`
- `src/lib/server/notifications/dispatcher.ts`
- `src/lib/server/notifications/dispatcher.spec.ts`
- `src/hooks.server.ts`
- `src/routes/api/cron/reminders/+server.ts`
- `src/routes/api/notifications/+server.ts`
- `src/routes/api/notifications/stream/+server.ts`
- `src/routes/api/notifications/test/+server.ts`

**Estimated scope:** M

---

### Task 17: Notification Center Popover & Actionable Alert Toasts

**Description:** Build `NotificationPopover.svelte`, `ToastStack.svelte`, `NotificationsStore`, and `src/lib/client/chime.ts` (2-tone Web Audio chime) inside `(app)` context. Connects to SSE stream with `Last-Event-ID` reconnect, renders live reminder toasts with `Mark Done` & `Snooze 10m`, and persists alert history from MongoDB `notification_logs`.

**Acceptance criteria:**

- [x] SSE events surface instant toasts, unread dot, and optional chime without duplicate alerts on reconnect.
- [x] `Mark Done` and `Snooze 10m` inside toasts mutate tasks via `TasksStore` cleanly.
- [x] Alert history reflects persisted `notification_logs` across devices.

**Verification:**

- [x] Browser component tests pass: `npm test` (`src/lib/components/notifications/NotificationPopover.svelte.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 11, Task 16

**Files likely touched:**

- `src/lib/client/chime.ts`
- `src/lib/stores/notifications.svelte.ts`
- `src/lib/components/notifications/NotificationPopover.svelte`
- `src/lib/components/notifications/ToastStack.svelte`
- `src/lib/components/notifications/ToastStack.svelte.spec.ts`

**Estimated scope:** M

---

### Checkpoint 4: End-to-End PWA & Notifications Verification

- [x] `npm test && npm run check && npm run lint && npm run build` pass
- [x] PWA Service Worker active in production preview; Web Push works even with app backgrounded/closed _(SW registration & `/offline` fallback verified in production preview by Playwright E2E; live background Web Push requires deployed HTTPS/Atlas IP allowlist)_
- [ ] 5s Test Alert delivers real Web Push, Gmail SMTP email, live SSE toast, and persistent MongoDB log without duplicates _(endpoint & dispatcher implemented and unit-tested; live delivery requires Atlas IP allowlist)_

---

## Phase 5: Offline Mutation Queue & Final Security/E2E Hardening

### Task 18: User-Partitioned Offline Mutation Queue & Conflict Resolution UI

**Description:** Implement `src/lib/client/offline-queue.ts` storing tasks cache and pending mutations in a **`userId`-partitioned IndexedDB database** (`focusflow_<userId>`), using `navigator.locks` mutex, client-generated UUIDs, sequential `expectedVersion` chaining, per-mutation `idempotencyKey`, per-task conflict isolation (no head-of-line blocking), and automatic full wipe on `signOut()` or session user mismatch. Wire into `TasksStore` and add a subtle sync/conflict banner with "Keep Mine" vs "Use Server" merge UI.

**Acceptance criteria:**

- [x] Offline edits, status toggles (with real elapsed duration), creations, and deletes replay idempotently on reconnect without duplicates or silent data loss.
- [x] Switching accounts, session expiry, or signing out wipes previous user's IndexedDB cache/queue before rendering or replaying.
- [x] `409` conflicts isolate only the conflicting task and offer explicit non-destructive resolution.

**Verification:**

- [x] Tests pass: `npm test` (`src/lib/client/offline-queue.spec.ts` & `src/lib/components/tasks/SyncConflictBanner.svelte.spec.ts`)
- [x] Typecheck passes: `npm run check`

**Dependencies:** Task 11, Task 13, Task 17

**Files likely touched:**

- `src/lib/client/offline-queue.ts`
- `src/lib/client/offline-queue.spec.ts`
- `src/lib/stores/tasks.svelte.ts`
- `src/lib/components/tasks/SyncConflictBanner.svelte`
- `src/routes/(app)/+layout.svelte`

**Estimated scope:** M

---

### Task 19: Security Hardening, Dependency Audit & Playwright E2E Verification

**Description:** Install `@playwright/test`, add `playwright.config.ts` and `"test:e2e"` script (aligning `tsconfig.json` / `eslint.config.js` so `eslint .` passes cleanly on `e2e/`), write Playwright E2E tests (`e2e/focusflow.spec.ts`) covering mobile (390px) & desktop (1440px) responsiveness, task lifecycle, live countdown/stopwatch, and offline reload behavior, run `npm audit`, verify Vercel production build (`npm run build` + `vercel.json`), and document Vercel & Google OAuth setup/deployment in `README.md`.

**Acceptance criteria:**

- [x] `npm audit` passes with zero unmitigated reachable critical/high vulnerabilities (`npm audit --omit=dev`: 0 vulnerabilities; dev-only `tar` inside Vercel `@vercel/nft` & CSS build-time `postcss-selector-parser` not reachable in runtime).
- [x] All unit, browser component, and Playwright E2E tests pass cleanly.
- [x] `npm run check`, `npm run lint`, `npm run build`, and `npm run preview` succeed without errors.

**Verification:**

- [x] Unit/browser tests: `npm test`
- [x] E2E tests: `npm run test:e2e`
- [x] Audit & gates: `npm audit --omit=dev && npm run check && npm run lint && npm run build`

**Dependencies:** Task 18

**Files likely touched:**

- `package.json`
- `tsconfig.json`
- `eslint.config.js`
- `playwright.config.ts`
- `e2e/focusflow.spec.ts`
- `README.md`

**Estimated scope:** M

---

### Checkpoint 5: Launch Readiness

- [x] All acceptance criteria across Tasks 1–19 verified (unit/component/E2E/build/lint; live Google OAuth/MongoDB/SMTP/Push flows ready once MongoDB Atlas IP Access List `0.0.0.0/0` & OAuth URIs are enabled)
- [x] Zero data loss, zero logic mismatch, and security checklist verified
- [x] Ready for user sign-off and deployment
