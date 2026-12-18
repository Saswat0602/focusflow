# FocusFlow

**FocusFlow** is a dark-first, minimalist task, schedule, deadline countdown, and notification Progressive Web App (PWA) built with **SvelteKit 3**, **Svelte 5 Runes**, **TypeScript**, **Tailwind CSS v4**, **Better Auth** (`@better-auth/mongo-adapter` + Google OAuth), **MongoDB Atlas**, **Web Push (VAPID)**, and **Gmail SMTP** — ready to deploy on **Vercel**.

---

## Core Features

- **Google OAuth & Persistent Sessions (`Better Auth` + MongoDB)**
  - Google sign-in with encrypted OAuth refresh tokens (`encryptOAuthTokens: true`, `accessType: 'offline'`).
  - Rolling 30-day session persistence and session/device revocation inside Settings.
- **4-State Task Lifecycle & Live Timers**
  - Status machine: **Not Started → In Progress → Paused → Completed** (+ computed **Overdue** badges).
  - Live per-task countdown (`Xd Xh` / `Xh Xm` / `Xm Xs` / `Xs` remaining or overdue) and active focus stopwatch (`loggedSeconds + activeRunStartedAt`).
  - Overview, Today, Week, and Month time-horizon views with timezone-aware midnight boundaries (`auto` / `manual` timezone mode).
  - Recurring schedules (`daily`, `weekly`, `monthly`) with deterministic idempotent next-instance spawning.
- **Web Push, Email & Live In-App Notifications**
  - Decoupled `task_reminders` dispatch engine with atomic `pending -> processing` lock, per-channel retry backoff, and idempotent `notification_logs`.
  - VAPID Web Push with SSRF-protected subscription validation and actionable notifications (`Mark Done`, `Snooze 10m`).
  - Gmail SMTP delivery (`nodemailer`) with HTML escaping, CRLF subject sanitization, and 6-digit OTP verification for custom notification emails.
  - Real-time SSE notification stream (`Last-Event-ID` catch-up, heartbeat, optional Web Audio chime) + **5s Test Alert** in Settings.
- **Mobile & Desktop PWA + Offline Resilience**
  - Responsive layout: fixed 248px desktop sidebar (`md+`), mobile sticky top bar + fixed 4-tab bottom navigation bar.
  - Dark mode by default (`#0B0C0F`) with Light Mode toggle and crisp Indigo `#5E6AD2` accent.
  - Production Service Worker caching static shell assets and `/offline` fallback only (strictly bypassing `/api/*` and private HTML).
  - `userId`-partitioned IndexedDB offline cache & ordered mutation queue with per-task conflict isolation (**Use Server** vs **Keep Mine**) and automatic IDB wipe on sign-out or account switch.

---

## Environment Configuration

Copy `.env.example` to `.env` and fill in your values:

| Variable               | Description                                                                 |
| ---------------------- | --------------------------------------------------------------------------- |
| `MONGODB_URI`          | MongoDB Atlas connection string (`mongodb+srv://...`)                       |
| `MONGODB_DB_NAME`      | Target MongoDB database name (`FocusFlow`)                                  |
| `BETTER_AUTH_SECRET`   | 32+ char cryptographically random secret                                    |
| `BETTER_AUTH_URL`      | App origin (`http://localhost:5173` locally, `https://your-app.vercel.app`) |
| `GOOGLE_CLIENT_ID`     | Google Cloud OAuth 2.0 Client ID                                            |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret                                        |
| `GOOGLE_REDIRECT_URI`  | Optional override if your client uses `/api/auth/google/callback`           |
| `EMAIL_USER`           | Gmail account address for SMTP delivery                                     |
| `EMAIL_PASS`           | Gmail App Password (16 characters, not regular Google password)             |
| `SMTP_HOST`            | `smtp.gmail.com`                                                            |
| `SMTP_PORT`            | `587`                                                                       |
| `CRON_SECRET`          | 32+ char random bearer token protecting `/api/cron/reminders`               |
| `VAPID_PUBLIC_KEY`     | Generated via `npx web-push generate-vapid-keys`                            |
| `VAPID_PRIVATE_KEY`    | Private VAPID key from the same command                                     |
| `VAPID_SUBJECT`        | Contact URI (`mailto:you@example.com` or `https://your-domain`)             |

---

## Setup & Deployment Checklist

### 1. MongoDB Atlas Network Access

Vercel Serverless Functions connect from dynamic IPs. In **MongoDB Atlas → Network Access**, add **`0.0.0.0/0`** (Allow Access from Anywhere) alongside your local development IP, and enforce strong database credentials.

> **Security note:** Never commit `.env` to Git. If any credentials were shared during development, rotate your MongoDB user password, Google OAuth secret, and Gmail App Password before public launch.

### 2. Google Cloud OAuth Redirect URIs

In **Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client**:

- Authorized JavaScript origins:
  - `http://localhost:5173`
  - `https://<your-vercel-domain>`
- Authorized redirect URIs:
  - `http://localhost:5173/api/auth/callback/google` (or set `GOOGLE_REDIRECT_URI` if using `/api/auth/google/callback`)
  - `https://<your-vercel-domain>/api/auth/callback/google`

### 3. Deploy to Vercel & Cron Reminders

- Push this repository and import the project into **Vercel** (`@sveltejs/adapter-vercel` with Node 24.x runtime is already configured).
- Add all environment variables from `.env.example` in **Vercel Project Settings → Environment Variables** (omit `GOOGLE_REDIRECT_URI` on Vercel unless overriding the default `/api/auth/callback/google` path).
- Set `BETTER_AUTH_URL` to your canonical `https://<your-vercel-domain>` URL (without a trailing slash).
- [vercel.json](vercel.json) configures Vercel Cron on `GET /api/cron/reminders` (`0 8 * * *` on Hobby). For minute-accurate **closed-tab / closed-browser** Web Push & Email delivery on Vercel Hobby, set either:
  1. `QSTASH_TOKEN` (free Upstash QStash exact-second webhook scheduling per reminder), **or**
  2. A free 1-minute monitor (e.g., `cron-job.org` or `.github/workflows/reminder-cron.yml`) calling `GET https://<your-vercel-domain>/api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>`. While an app tab is open, FocusFlow also dispatches due reminders automatically.

---

## Commands

```bash
# Development server
npm run dev

# Format, typecheck (app + service worker), and lint
npm run format
npm run check
npm run lint

# Unit & Chromium component tests
npm test

# Production build & preview
npm run build
node --env-file=.env ./node_modules/.bin/vite preview --port 4173

# Playwright end-to-end tests against production build
npm run test:e2e
```
