# Implementation Plan: FocusFlow (PWA)

## Overview

Build a production-grade, mobile-first and desktop Progressive Web App (**FocusFlow**) inspired by the minimalist Cadence tracker on top of the existing **SvelteKit 3.5.3 + Svelte 5 (Runes) + TypeScript 6 + Tailwind CSS v4** workspace, deployed to **Vercel**. The application uses **Better Auth** with **Google OAuth** (encrypted OAuth tokens + persistent Google refresh tokens + rolling server sessions) backed by **MongoDB Atlas** (`@better-auth/mongo-adapter` and shared `mongodb` singleton pool), supports task scheduling, deadlines, 4-state task lifecycle (`not_started`, `in_progress`, `paused`, `completed`), priorities, live per-task countdown & active work timers, real **Web Push (VAPID)** notifications across mobile and laptop devices, **Gmail SMTP** email alerts via **Nodemailer**, dark-mode-first responsive UI (with light mode toggle), custom FocusFlow tab/app icon, and offline-resilient PWA sync with zero logic mismatches, zero data loss, and strict security controls. Each completed phase is committed cleanly to git after passing verification checkpoints.

---

## Architecture Decisions & Source Citations

1. **SvelteKit 3.5.3 Runtime, CSP & Vercel Adapter (`@sveltejs/adapter-vercel`)**
   - _Decision:_ Replace `@sveltejs/adapter-auto` with `@sveltejs/adapter-vercel` (`runtime: 'nodejs24.x'`) configured directly inside `vite.config.ts` (`sveltekit({ adapter: adapter({ runtime: 'nodejs24.x' }), csp: { mode: 'auto', directives: ... } })`, as `svelte.config.js` is unsupported in SvelteKit 3).
   - _Vercel Serverless & Reminder Execution:_ Because Vercel runs serverless functions (not a permanently resident Node daemon), background reminders run via `vercel.json` Cron Jobs triggering `GET /api/cron/reminders` (authenticated with `CRON_SECRET` via SHA-256 `timingSafeEqual`), supplemented by an authenticated per-user dispatch trigger when tabs are active and a local dev-mode ticker (`dev === true`) so reminders fire smoothly both locally and on Vercel! (Note: Vercel Hobby limits native cron frequency to daily; `vercel.json` + standard `GET /api/cron/reminders` works seamlessly on Vercel Pro minute-crons OR external free minute-schedulers like cron-job.org / Upstash QStash calling the same `CRON_SECRET`-protected endpoint!).
   - _MongoDB Serverless Connection Pooling:_ Use global `MongoClient` caching in `src/lib/server/db/client.ts` with bounded `maxPoolSize: 10`, `minPoolSize: 0`, and `serverSelectionTimeoutMS: 5000` so warm Vercel functions reuse connections without exhausting Atlas connection limits.
   - _CSP & Security Headers:_ Configure CSP inside `vite.config.ts` (`mode: 'auto'`) and attach `nonce="%sveltekit.nonce%"` on the anti-FOUC theme script in `src/app.html` so SvelteKit automatically nonces/hashes its inline hydration scripts and styles. In `src/hooks.server.ts`, wrap responses (including early `/api/auth/*` responses from `svelteKitHandler` via safe `Response` cloning preserving multi-value `Set-Cookie`) to apply `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`.
   - _Build-Safety & Runtime Env:_ Lazy-initialize env, MongoDB client, Better Auth, Nodemailer, and Web Push inside getters rather than module top-level evaluation; guard `hooks.server.ts` `init()` with `if (building) return;` so `npm run build` (`analyse` + `prerender`) succeeds cleanly without runtime secrets.
   - _Branding & Defaults:_ UI uses **FocusFlow** branding with a custom geometric FocusFlow SVG tab icon (`src/lib/assets/favicon.svg` + `static/icons/`) and defaults to **dark mode** (anti-FOUC inline script in `src/app.html` + `user_preferences.theme: 'dark'`) with full light/dark switching.
   - _SvelteKit 3 Module Conventions:_ Verified against `node_modules/@sveltejs/kit/types/index.d.ts`: use `#lib/*` subpath imports (fixing `package.json` `"#lib": "./src/lib/index.ts"`), `$app/env` (`building`, `browser`, `dev`, `version`), `$app/state`, `$app/service-worker`, `$app/manifest` (`{ path }` entries), and `$env/dynamic/private` / `$env/dynamic/public`. Note `runes: true` precludes `$store` auto-subscription inside `.svelte.ts` files (use SSR `data.user` + explicit `authClient` actions).

2. **Authentication & Refresh Token Strategy (`better-auth` + `@better-auth/mongo-adapter`)**
   - _Decision:_ Configure Better Auth with `mongodbAdapter(db, { client })` (MongoDB Atlas replica-set transactions), `account: { encryptOAuthTokens: true }`, `sveltekitCookies(getRequestEvent)`, `svelteKitHandler({ event, resolve, auth, building })` in `src/hooks.server.ts`, and `createAuthClient` from `better-auth/svelte`.
   - _Google OAuth & Refresh Tokens:_ Configure `socialProviders.google` with `accessType: "offline"` and `prompt: "select_account consent"` so Google issues a persistent `refreshToken` encrypted at rest in MongoDB's `account` collection (handling Google's behavior of omitting `refresh_token` on subsequent refreshes). Configure rolling sessions (`expiresIn: 30 days`, `updateAge: 24 hours`) with `httpOnly`, `sameSite: 'lax'`, and `secure` (in production) cookies.
   - _Session & Redirect Safety:_ `/api/account/sessions` exposes only sanitized session metadata (`id`, `userAgent`, masked IP, `createdAt`, `expiresAt`, `isCurrent`) and boolean OAuth status (`connected`, `hasRefreshToken`, `expiresAt`)—never raw `session.token` or Google OAuth tokens. `/login` validates `redirectTo` (`startsWith('/') && !startsWith('//')`) to prevent open redirects.
   - _Sources:_
     - https://www.better-auth.com/docs/integrations/svelte-kit
     - https://www.better-auth.com/docs/adapters/mongodb
     - https://www.better-auth.com/docs/authentication/google

3. **Zero-Data-Loss MongoDB Data Model (`FocusFlow` DB)**
   - _Decision:_ Use native `mongodb` driver sharing one singleton `MongoClient` with Better Auth (`src/lib/server/db/client.ts`), validated at boundaries with **Zod**. Call `ensureIndexes()` automatically inside `hooks.server.ts` `init()` (guarded by `if (building) return;`).
   - _Collections:_
     - Better Auth core (`user`, `session`, `account`, `verification`)
     - `tasks` (client-or-server UUID v4 string `_id`, `userId`, `title`, `description`, `status`, `priority`, `horizon`, `scheduledAt`, `deadlineAt`, `estimatedMinutes`, `startedAt`, `activeRunStartedAt`, `loggedSeconds`, `completedAt`, `repeat`, `repeatSeriesId`, `repeatSourceId`, `spawnedNextTaskId`, `recurrenceAnchor`, `channels`, `version`, `idempotencyKey`, `deletedAt`, `createdAt`, `updatedAt`)
     - `task_reminders` (decoupled from `tasks.version`! `_id`, `userId`, `taskId`, `triggerAt`, `offsetMinutes`, `channels`, `status: 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled'`, `webPushState: 'pending' | 'sent' | 'failed' | 'skipped'`, `emailState: 'pending' | 'sent' | 'failed' | 'skipped'`, `processingAt`, `attemptCount`, `sentAt`, `lastError`, `deletedAt`)
     - `mutation_receipts` (short-lived 24h TTL collection keyed by `{ userId, mutationId }` so retried `PATCH`/`DELETE` requests after dropped responses replay idempotently without false `409` conflicts)
     - `push_subscriptions` (`_id`, `userId`, `endpoint` **unique index**, `keys`, `deviceLabel`, `failureCount`, `lastSuccessAt`, timestamps)
     - `notification_logs` (`_id`, `userId`, `taskId`, `reminderId` **unique partial index**, `taskTitle`, `recipientEmail`, `webPushStatus`, `webPushDeliveredCount`, `emailStatus`, `errorSummary`, `readAt`, `createdAt`)
     - `user_preferences` (`_id: userId`, `timezone`, `timezoneMode: 'auto' | 'manual'`, `notificationEmail`, `notificationEmailVerified`, `pendingEmailVerification`, `theme`, `soundEnabled`, `defaultChannels`, `defaultReminderOffsetMinutes`, `updatedAt`)
   - _Partial Index & Data-Loss Safeguards:_
     - Use **unique partial indexes** (`partialFilterExpression: { deletedAt: null }`) for `{ userId, idempotencyKey }` and `{ userId, repeatSourceId }` so soft-deleted tasks never block re-creation or restore.
     - **Client-generated UUID v4 task IDs** accepted on `POST /api/tasks` eliminate offline temp-ID chain bugs.
     - **Atomic recurring completion:** Inside a MongoDB transaction, check `spawnedNextTaskId` before spawning so reopening and re-completing a task never throws `E11000` or creates duplicates. Compute next occurrence from `recurrenceAnchor` (`localTime`, `dayOfMonth`, `weekday`) using `@date-fns/tz` so month-end clamping (31st -> Feb 28 -> Mar 31) and DST transitions never drift.

4. **Zero-Logic-Mismatch Domain Rules (`src/lib/domain/`)**
   - _Timezone Sync & Midnight Reactivity:_ On login/load, client sets a lightweight validated IANA timezone cookie (`ff_tz`) so initial SSR and hydration agree immediately. `user_preferences.timezoneMode` (`'auto' | 'manual'`) prevents auto-sync from silently overwriting a manually pinned timezone. `clock.svelte.ts` drives both live countdowns/stopwatches (clamped `>= 0` against clock skew) AND reactive midnight/minute boundaries for `bucketTasks()`.
   - _Single Bucket Truth (`bucketTasks()` in `src/lib/domain/time-buckets.ts`):_
     - Week boundaries are explicitly **Monday 00:00:00 to Sunday 23:59:59.999** (`weekStartsOn: 1`) in user's IANA timezone.
     - `deadlineAt` takes precedence over `horizon` whenever set (and `scheduledAt` determines day placement when `deadlineAt` is unset).
     - **Today:** (`deadlineAt` falls today) OR (active overdue `status !== 'completed' && deadlineAt < startOfToday`) OR (`deadlineAt === null && horizon === 'today'`). Completed tasks remain in Today's denominator (`done / total`) for the day they are due/completed.
     - **This Week:** tasks whose `deadlineAt` (or `scheduledAt`) falls in `[weekStart, weekEnd]` OR (`deadlineAt === null && horizon === 'week'`). Overview's `This Week` metric matches `/week` 100%.
     - **This Month:** tasks whose `deadlineAt` (or `scheduledAt`) falls in `[monthStart, monthEnd]` OR (`deadlineAt === null && horizon === 'month'`).
   - _4-State Status & Timer Machine:_
     - `not_started` ↔ `in_progress` ↔ `paused` ↔ `completed`.
     - Entering `in_progress` sets `startedAt ??= now` and `activeRunStartedAt = now`. Moving to `paused` flushes elapsed seconds (`Math.max(0, floor((now - activeRunStartedAt)/1000))`) into `loggedSeconds` and clears `activeRunStartedAt`.
     - Moving to `completed` flushes active time, sets `completedAt`, marks pending `task_reminders` as `'cancelled'`, and spawns the next recurring instance (recomputing `task_reminders` from `offsetMinutes`). Reopening (`completed -> in_progress | paused | not_started`) re-arms ONLY future reminders (`triggerAt > now`)—never firing stale past reminders.
     - Offline timer mutations carry bounded `clientTimestamp` (clamped to `[serverNow - 24h, serverNow + 60s]`) so offline stopwatch runs preserve real duration upon sync.

5. **Reliable Notification & Reminder Pipeline (Service Worker BEFORE Web Push!)**
   - _Phase Ordering:_ PWA Manifest, Icons, and `src/service-worker/index.ts` are built **before** Web Push subscription and testing so Push registration and background `push` rendering work end-to-end when built.
   - _Decoupled Atomic Reminder Dispatcher (`task_reminders` collection):_
     - Claims due reminders (`deletedAt: null`, `status: 'pending'`, `triggerAt: { $lte: now }`) via atomic `findOneAndUpdate` (`status: 'processing'`, `processingAt: now`) without touching `tasks.version`. Re-checks parent task `{ deletedAt: null, status: { $ne: 'completed' } }` immediately before I/O.
     - Tracks `webPushState` and `emailState` independently so a transient SMTP failure never triggers duplicate Web Push deliveries on stale-lock retry!
     - Writes one idempotent `notification_logs` entry keyed by unique `reminderId` (with `Last-Event-ID` catch-up for SSE).
   - _Web Push (`web-push`):_ Unique `{ endpoint }` index transfers ownership cleanly on re-login; `signOut()` calls `pushManager.getSubscription().unsubscribe()` and `DELETE /api/push/subscribe` to prevent cross-account push leaks on shared devices. `POST /api/push/subscribe` blocks SSRF (`https:` required, rejects localhost/private/link-local/DNS-private targets).
   - _Gmail SMTP (`nodemailer`):_ Escapes all HTML content, strips `\r`/`\n`/control chars from `subject`, and restricts non-Google `notificationEmail` destinations until verified via a rate-limited 6-digit OTP code (preventing open Gmail relay abuse).
   - _SSE Stream (`GET /api/notifications/stream`):_ Returns `401` (not `302` redirect) when unauthenticated, enforces max 5 concurrent streams per user, emits 25s `: keepalive\n\n` heartbeats + `X-Accel-Buffering: no`, and replays missed `notification_logs` via `Last-Event-ID`.

6. **PWA Shell Isolation, Offline Queue & Security Hardening**
   - _SSR Context Isolation:_ Instantiate `TasksStore`, `PreferencesStore`, `NotificationsStore`, and `ClockStore` inside `(app)/+layout.svelte` via `setContext`/`getContext`—zero module-level mutable user singletons (prevents cross-user SSR leakage in `adapter-node`).
   - _Offline PWA Shell vs Private Data:_ Authenticated HTML & `/api/*` carry `Cache-Control: private, no-store` and are NEVER cached in the Service Worker. Static JS/CSS/icons/fonts (`$app/manifest` `immutable` & `assets`) are precached alongside an unauthenticated `/offline` static shell fallback. When offline, client renders from `userId`-partitioned IndexedDB cache (`focusflow_<userId>`) and wipes any mismatching/signed-out user IDB databases immediately on session change, expiry, or `signOut()`.
   - _Offline Mutation Queue:_ Uses `navigator.locks` mutex, client UUIDs, sequential per-task `expectedVersion` chaining, per-mutation `idempotencyKey` (`mutation_receipts`), isolated per-task `409`/`422` handling (no head-of-line blocking), and a non-destructive conflict merge modal ("Keep Mine" vs "Use Server") instead of silent rollback!
   - _Additional Guards:_ Escaped `$regex` + pagination on `GET /api/tasks`, UUID v4 validation on `[id]` routes, SHA-256 hashed `crypto.timingSafeEqual` for `CRON_SECRET`, and IP + `userId` TTL rate limiting across auth, push, test-alert, SSE, and write endpoints.

---

## Pre-Build Security & Environment Notes

1. **Rotate Exposed Credentials Before Production:** MongoDB password, Google Client Secret, and Gmail App Password were shared in chat; rotate them prior to any public deployment.
2. **Additional `.env` Keys Needed:**
   - `BETTER_AUTH_SECRET` (32+ chars)
   - `BETTER_AUTH_URL` (`http://localhost:5173` for dev)
   - `CRON_SECRET` (32+ chars)
   - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (generated via `web-push`)
3. **Google Cloud Console Redirect URI:** Register `{BETTER_AUTH_URL}/api/auth/callback/google`.

---

## Task List

### Phase 1: Environment, Database & Auth Foundation

- [x] Task 1: Project Configuration, Env Validation & Vercel Adapter
- [x] Task 2: MongoDB Singleton Client & Collection Indexes
- [x] Task 3: Better Auth with MongoDB Adapter & Google OAuth (Encrypted Refresh Tokens)
- [x] Task 4: Auth Routes, Login UI & Protected App Gate
- [x] Checkpoint 1: Auth & Database Foundation _(check/lint/test/build pass; live Atlas ping requires IP Access List)_

### Phase 2: Domain Model, Pure Timezone/Timer Logic & Task CRUD

- [x] Task 5: Domain Schemas, 4-State Status Machine & Timezone Bucket Logic
- [x] Task 6: Task Repository, Reminders Sync & MongoDB Atomic Operations
- [x] Task 7: Task REST API Endpoints with Validation, Idempotency & Rate Limiting
- [x] Checkpoint 2: Domain & Task API Verification

### Phase 3: Cadence-Inspired Responsive App Shell, Views & Live Timers

- [x] Task 8: Design Tokens, SSR-Safe Context Stores & `(app)` Responsive Shell
- [x] Task 9: Task Row with Live Countdown Timer, 4-State Control & Work Stopwatch
- [x] Task 10: Quick-Add Bar & Task Inspector Slide-Over Drawer
- [x] Task 11: Overview, Today, Week & Month Route Views
- [x] Checkpoint 3: UI/UX & Responsive Verification

### Phase 4: Preferences, Service Worker, Web Push & Email Notifications Engine

- [x] Task 12: User Preferences, Timezone Mode & Verified Notification Email Settings
- [x] Task 13: PWA Manifest, App Icons & Service Worker (`src/service-worker/`)
- [x] Task 14: Web Push VAPID Setup, SSRF-Safe Subscriptions & Push Client
- [x] Task 15: Gmail SMTP Email Dispatcher & Sanitized Templates
- [x] Task 16: Decoupled Atomic Reminder Scheduler, Notification Logs & SSE Stream
- [x] Task 17: Notification Center Popover & Actionable Alert Toasts
- [x] Checkpoint 4: End-to-End PWA & Notifications Verification _(check/lint/19 test files/SW build/adapter-vercel build pass; live Atlas/push/SMTP delivery pending IP allowlist & online preview)_

### Phase 5: Offline Mutation Queue & Final Security/E2E Hardening

- [x] Task 18: User-Partitioned Offline Mutation Queue & Conflict Resolution UI
- [x] Task 19: Security Hardening, Dependency Audit & Playwright E2E Verification
- [x] Checkpoint 5: Launch Readiness _(check/lint/21 test files/50 tests + 3 Playwright E2E/production build/0 prod audit vulns; Atlas IP Access List required for live Google OAuth & DB sync)_

---

## Risks and Mitigations

| Risk                                                                   | Impact   | Mitigation                                                                                                                                               |
| ---------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `better-auth/svelte-kit` vs SvelteKit 3.5.3 / TS 6 compatibility       | High     | Verify `better-auth` + `@better-auth/mongo-adapter` in Task 3; validate `npm run check` and OAuth callback early.                                        |
| Build-time evaluation of secrets/DB during `npm run build` (`analyse`) | High     | Lazy getters for env/DB/auth/SMTP/push + `if (building) return;` inside `hooks.server.ts` `init()`.                                                      |
| Server vs Client timezone & midnight boundary drift                    | High     | Persist `ff_tz` cookie + `timezoneMode` (`auto`/`manual`) in `user_preferences`; reactive `clock.svelte.ts` updates midnight/overdue buckets live.       |
| Duplicate notifications or `version` races during background dispatch  | Critical | Dedicated `task_reminders` collection with atomic `pending -> processing` lock, separate `webPushState`/`emailState`, and unique `reminderId` log index. |
| Cross-user data leaks in SW caches, IndexedDB, or Push subscriptions   | Critical | `no-store` bypass on `/api/*` & private HTML; `userId`-partitioned IDB wiped on user mismatch/sign-out; unique `endpoint` index unbound on `signOut()`.  |
| ESLint `projectService` & `check` skipping excluded SW or `e2e/` files | Medium   | Dedicated `src/service-worker/tsconfig.json`, `tsc --noEmit` in `check` script, SW globals override in `eslint.config.js`, and E2E tsconfig alignment.   |

## Confirmed Decisions

- **App Brand & Theme:** **FocusFlow** branding with Cadence-inspired minimalist UI, **dark mode by default** (with light mode toggle), and custom FocusFlow icon in the browser tab and PWA icons.
- **Task Statuses:** 4-state lifecycle (`Not Started`, `In Progress`, `Paused`, `Completed` + computed `Overdue`).
- **Deployment:** **Vercel** (`@sveltejs/adapter-vercel`, `vercel.json` Cron on `GET/POST /api/cron/reminders`).
- **Notification Email Policy:** Default to verified Google account email; custom email addresses require a rate-limited 6-digit verification OTP before receiving alerts.
- **Git Workflow:** Commit cleanly at the end of each completed phase after passing its checkpoint.
