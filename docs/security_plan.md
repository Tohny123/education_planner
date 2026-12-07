# Security Plan

The cross-cutting security **rules** and the tests that prove them. Where each fact lives: sign-in, sessions, and Supabase Auth settings are in [`auth.md`](./auth.md); schema, RLS, roles, and data lifecycle are in [`database.md`](./database.md); technology choices are in [`structure.md`](./structure.md) → Stack; how things are deployed (workflows, Render, Cloudflare, secrets inventory, runbooks) is in [`deployment.md`](./deployment.md).

Contents: [Scope](#scope-and-threat-model) · [1. Backend](#1-backend) · [2. Frontend (SPA)](#2-frontend-spa) · [3. Deployment](#3-deployment) · [Deferred](#deferred--out-of-scope-for-this-mvp)

---

## Scope and Threat Model

This is a public MVP/demo shown to a small group of invited testers using pseudonymous test data, not production-grade hosting or a deployment for real classrooms. The design goal is to **store as little as possible and protect what is stored**: identity data is an email (held only by Supabase Auth), a chosen nickname, and a saved timezone, while grades, feedback, enrollments, and messages are linked to that identity, so a leak of the database plus the auth provider would still expose them. School emails are often `first.last@school.edu`, so treat the pseudonymity as thin.

Practical consequences:
- Do not describe the app as storing "only a nickname and email" in public copy. "No names, birthdates, or addresses beyond your email, chosen nickname, and saved timezone" is accurate.
- **No real student or school data may be used** until legal, privacy, and operational reviews are complete. The current MVP is for pseudonymous test data and a small invited tester group.
- Anyone can register as a teacher in the MVP/demo (no teacher verification or mandatory teacher invitation; acceptable only within this small invited-tester/demo scope and the prohibition on real student/school data), so teachers are untrusted users when designing messaging.
- The code is public (MIT). Assume attackers can read it, these docs, and the deferred list below.
- **Third parties see data by design:** Cloudflare terminates TLS and sees all traffic, including cookies and POST bodies; Render runs the service; Supabase stores the database and login-code delivery; **Resend.com** receives notification recipients and, for Supabase custom SMTP delivery, login-code emails. Mention these in any privacy statement, and disclose in privacy and retention documentation that other users' free-text content may continue to contain identifying information about a deleted user. Cloudflare cannot be bypassed for encryption while it proxies HTTP (it must decrypt to apply WAF and cache rules), and browser-side encryption would not help because Cloudflare serves the JavaScript. The mitigation is keeping sensitive data out of requests: codes are single-use and short-lived, invite tokens live in the URL fragment, and sessions are `HttpOnly`.
- Rules were cross-checked against the OWASP Cheat Sheet Series (Secrets Management, Session Management, Forgot Password, CSRF Prevention, Node.js Security, Docker/Node, GitHub Actions Security). Deliberate deviations are stated next to the rule.

---

## 1. Backend

*(Express API, database access, email relay.)*

### Authentication and sessions
All sign-in and session rules (email codes, pending sessions, `__Host-sid` cookie, expiry, one session per browser, adapter boundary) are in [`auth.md`](./auth.md). Rules that apply across the API:
- **No `GET` under `/auth`**, and nothing sensitive in query strings.
- **Tokens:** session and invite tokens are 256-bit values from `crypto.randomBytes(32)` (base64url); only SHA-256 hashes of session tokens are stored. Join codes (10 digits, `crypto.randomInt`) and email codes (6–8 digits) are not tokens of this class: they rely on short expiry, single use or authenticated use, and rate limits. Never use `Math.random()`.
- **Link construction** (notification emails) uses the configured `APP_ORIGIN`, never `Host` or `X-Forwarded-Host`.

### CSRF defense (layered, `verifyOrigin.ts`)
Applies to every non-`GET` route:
1. `Sec-Fetch-Site` must be `same-origin`; `cross-site` **and** `same-site` are rejected (staging and production share a registrable domain; sibling hosts are not trusted).
2. If the header is absent, `Origin` must exactly equal `APP_ORIGIN` (missing, `null`, and look-alike origins like `<APP_ORIGIN>.evil.com` are rejected; `Referer` is used only when `Origin` is absent).
3. Requests with a body must be `Content-Type: application/json`, and every non-`GET` request must carry `X-App-Client: web`, which browsers send cross-origin only after a CORS preflight. CORS allows only `APP_ORIGIN`.
4. `SameSite=Lax` and the `__Host-` prefix are defense in depth, not the primary control.
5. No `GET` handler changes state.
The target origin always comes from configuration.

### Access policies and rate limits
- **Route access policies:** every route is registered with an explicit policy (`public`, `pending`, `authed`, `teacher`, `student`; see [`structure.md`](./structure.md) → API surface). There are no unused or auto-generated routes.
- **Persistent limiter:** `rateLimit.ts` uses the Postgres `rate_limits` table so limits survive restarts and spin-downs. Keys have the form `<rule>:<scope>:<subject>`; email and IP subjects are stored as an HMAC-SHA-256 (secret key, never a plain hash, which could be reversed by guessing), never raw. IPv6 addresses are limited by their `/64` prefix, because one holder controls the whole prefix; IPv4 by full address. Format details are in [`database.md`](./database.md).
- **Scopes:**
  - `POST /auth/request-code`: per IP, per normalized email, plus a per-email cooldown (inbox bombing, email quota).
  - `POST /auth/verify`, `POST /auth/register`, `PATCH /auth/me`: per IP, and per user when authenticated. "Nickname taken" is revealed only to a pending or authenticated session. Rename is limited so names cannot be churned to probe or impersonate.
  - `POST /enrollments/join`: per user and per IP, with one uniform error for invalid, expired, and non-existent invites.
  - `POST /messages/*`: per teacher and per thread.
- **Client IP:** Cloudflare sends `CF-Connecting-IP`; the app trusts it **only when** the request carries the secret origin-lock header (see Deployment). Otherwise the request is rejected before it reaches any route. Header chains on Render are verified on staging (see [`deployment.md`](./deployment.md)); `trust proxy` is set to the verified hop count, never `true`.

### Authorization (IDOR) and data exposure
- **Ownership in the SQL** (mandatory alongside API route authorization and explicit RLS policies—RLS does not replace backend ownership checks), not fetch-then-compare, joined up to `classes.teacher_id`, `enrollments`, or `message_threads`; a resource the caller does not own returns `404` (not `403`).
- **Flat routes** (`PATCH/DELETE /announcements/:id`, `PATCH/DELETE /assignments/:id`, publish/unpublish, `GET /assignments/:id/grades`, `PUT /assignments/:id/grades/:studentId`, `POST /messages/:id/resend`) must join up to the owning teacher.
- **Grading:** creating or editing grades checks both class ownership and that the target student is currently enrolled. Teachers may view historical grades (`GET /assignments/:id/grades`) for students no longer enrolled in their class, while grade edits/creation remain blocked while unenrolled.
- **Student endpoints** filter `assignments.status = 'published'` **and** current enrollment. Removed students keep grade rows but cannot read them; if they rejoin with a valid invite, their existing historical grades and class history become visible again (still scoped to their own grades and published assignments).
- **Messaging:** `POST /messages/with/:studentId` and `POST /messages/:id/resend` verify the student is active (`deleted_at IS NULL`) and currently enrolled in at least one class owned by that teacher. After enrollment ends, existing threads remain visible to both sides, while new sends and resends are rejected.
- **Identity by ID**, never nickname. Random UUID primary keys.
- **Explicit response DTOs**: every route maps rows to a Zod response shape. No response ever contains an email address.
- **Health:** `GET /health` returns only `{ok: true}`.

### Email relay and messaging
- **Notification-only emails** (`emailService.ts`): message bodies never leave the database. The email says only "new message from {nickname}" with a link to the fixed inbox URL, which keeps teacher-controlled text out of emails from our domain.
- Fixed subject; strip `\r`/`\n` from any value reaching a header; plain text (or HTML-escaped nickname); one email per recipient; no user emails in `Reply-To` or custom headers; SPF, DKIM, and DMARC on `no-reply@`; footer says replies are not read. Scrub recipient addresses from logs.
- Sent through the **Resend.com HTTPS API** (Render's free tier blocks SMTP). The recipient address comes from the auth adapter at send time and is never persisted.
- **Thread and status integrity:** unique `(teacher_id, student_id)`; create threads with `INSERT … ON CONFLICT DO NOTHING`; persist the message first, send after responding; only `pending`, `sent` (provider accepted, not delivered/read), and `failed` statuses exist; `pending` older than 5 minutes counts as `failed`; resend is one atomic `UPDATE … SET email_delivery_status='pending' … WHERE … RETURNING` that also enforces current enrollment and active-student status so concurrent clicks never create duplicate sends.

### Input validation and text rules
- **Zod on every input:** bodies `.strict()` (blocks mass assignment), params as UUIDs, query values as plain scalars. Only `express.json` is registered, `limit: '32kb'`.
- **ReDoS-safe validators:** cap length before any regex; no nested quantifiers or overlapping alternation; CI lints with `eslint-plugin-security` plus a safe-regex check; tests feed pathological strings.
- **Link blocking** (`utils/links.ts`, one shared refinement in `validators/text.ts`): NFKC-normalize; treat Unicode dots as `.`; reject control, zero-width, and bidi characters; find URL-like tokens (scheme, `www.`, userinfo `@`, bare dotted token with a letter-only last label); a token passes only if it parses as `https://` with no userinfo or non-default port and its hostname equals or is a dot-delimited subdomain of an allowlisted domain (`youtube.com`, `youtu.be`, `twitter.com`, `x.com`, `instagram.com`, `facebook.com`, `linkedin.com`, `reddit.com`; one config constant). Fail closed. Limits: stops lazy links, not obfuscation.
- **Nicknames and timezones:** `nicknameService.ts` enforces the character allowlist, reserved words, `Deleted-User-` prefix (system-generated `Deleted-User-{id}` on account deletion is exempt from the 3–32 character limit), global case-insensitive uniqueness, and the 21-day reservation of the previous nickname after a rename (blocking other users while allowing the original owner to reclaim it, and never blocking the new nickname for its owner). Onboarding and Settings timezone updates (`PATCH /auth/me`) validate the user's selected IANA timezone identifier, and assignment `due_at` values are validated as Unix timestamps (seconds) representing specific instants.

### Errors, caching, and headers
- **Sanitized production errors** (`errorHandler.ts`): no stack traces or raw Postgres/Drizzle errors; unique-violations map to generic responses (`409 nickname_taken` only in onboarding and rename).
- **Process safety:** on `uncaughtException` / `unhandledRejection`, log and exit; Render restarts the service. Handle `SIGTERM` by draining requests and closing the Postgres pool.
- **No caching of authenticated data:** `Cache-Control: no-store` on authenticated API responses.
- **Header ownership (exactly one owner each):** `helmet` in Express sets all security headers for API and pages, including **HSTS** and the static CSP (see Frontend). Cloudflare's own HSTS setting stays **off**; no header is set in two places.

### Logging
Never log tokens, codes, join codes, session ids, emails, message bodies, cookies, `Authorization` headers, or query strings. Log user and resource IDs only. Structured JSON (Pino) with redaction for `cookie`, `set-cookie`, `authorization`; neutralize newlines and control characters in untrusted values; correlate sessions by a salted hash of the session id. Write audit lines (IDs only) for account deletion, grade writes, onboarding, nickname changes, and message sends/resends. Watch for spikes in failed verifies, failed joins, and email send failures. Render's log retention is short; do not depend on it for audit.

### Backend tests
- **Authorization matrix:** hit every registered route as unauthenticated, pending, wrong-role, right-role-not-owner, and owner; assert `401`/`403`/`404`/success. The route list is derived from registered routes; the test fails if a route lacks a policy.
- **Auth tests** listed in [`auth.md`](./auth.md) → Required tests.
- **Account deletion:** teacher deletion leaves no classes, invites, enrollments, announcements, assignments, grades, threads, or messages; no table contains the old email.
- **Invites:** revoke, regenerate, and expiry invalidate both the 10-digit join code and the invite link; at most one row per class; expired-but-unpurged invites cannot be redeemed; concurrent redemptions are safe and create at most one enrollment; cleanup removes expired rows.
- **Threads and messaging:** concurrent first sends create exactly one thread. **Resend race:** concurrent resends trigger one send (no duplicate sends); stale `pending` becomes resendable. **Enrollment ends:** threads stay visible to both sides while new sends and resends are rejected.
- **Link blocking:** shared fixtures (allowed hosts and subdomains, `youtube.com.evil.com`, `evil.com/youtube.com`, userinfo tricks, `http://`, `javascript:`, bare domains, Unicode dots, zero-width characters).
- **Grading rules:** settings lock, score bounds (any positive `max_points` including `1`; `<= 0` rejected), ungraded rejects scores, teacher read access to historical grades of removed students, blocked grade writes while unenrolled, and student grade visibility removed on unenrollment and restored on rejoining.
- **Timezones and due dates:** invalid timezone rejected on onboarding and Settings update (`PATCH /auth/me`); valid timezone update persists; due dates stored as Unix timestamps (seconds) representing specific instants.
- **Nicknames:** allowlist, reserved words, system-generated `Deleted-User-{id}` exemption from the 3–32 character limit, case-insensitive uniqueness, rename any time (rate-limited), and 21-day reservation of the previous nickname on rename (exact 21-day boundary behavior, case-insensitive collision checks, other users blocked while the original owner can reclaim within 21 days, deleted owner's reservation remains blocked until expiry, expired reservations unblocked, and new nickname remains available to its owner).
- **RLS and SQL ownership:** RLS policies verified under the actual `app_runtime` role without `BYPASSRLS`, alongside mandatory SQL ownership checks returning `404` for unowned resources.
- **Errors:** production responses contain no stack traces or constraint names.
- **CSRF:** cross-site and same-site POSTs rejected; missing `X-App-Client`, `text/plain`, `Origin: null`, and look-alike origins rejected; no `GET` mutates state.
- **Host safety:** a forged `Host` or `X-Forwarded-Host` never changes a link in an email.
- **Origin lock:** requests with missing, forged, or duplicate `X-Origin-Auth` headers get a rejection and never reach routes; a forged `CF-Connecting-IP` is ignored without valid origin lock.
- **Email privacy:** no API response contains an email address.

---

## 2. Frontend (SPA)

*(Vite + React, React Router Declarative mode, served by Express.)*

### URLs, tokens, and redirects
- **Invite tokens live in the URL fragment** (`/join#<token>`). Fragments are never sent to the server, so tokens cannot appear in server, proxy, or CDN logs or `Referer`. The page reads the fragment, removes it with `history.replaceState`, keeps the token **in page memory only**, and sends it in a `POST` body. An unauthenticated visitor signs in first (the emailed code is typed in, so the `/join` tab stays open) and continues; if the tab was closed they reopen the invite link.
- **No credentials in web storage:** session ids and invite tokens never touch `localStorage` or `sessionStorage`; the session lives only in the `HttpOnly` cookie.
- **Open redirect:** `?next=` on `/login` and `/join` is validated by our own helper as a safe relative path (reject `//`, schemes, backslashes). It never carries tokens. React Router's own redirect handling is not relied on.
- **No URL-driven requests:** `lib/api.ts` calls a fixed list of endpoints with fixed methods. Paths, methods, and parameters are never built from the URL, `window.name`, `document.referrer`, or `postMessage` data.

### Routing and guards
- **Declarative mode only** (`BrowserRouter`, `<Routes>`); never `HashRouter`; no Framework or Data mode (no loaders, actions, or server rendering). Keep `react-router` at or above the pinned floor in [`structure.md`](./structure.md) and watch its advisories.
- **Guards are UX, not security.** `routes.tsx` redirects based on `POST /auth/session`, but all protected data comes from the API, which authorizes every request. Never rely on hiding UI for authorization.
- **Role isolation:** role-prefixed route trees keep UIs separate.
- **Fallback:** Express returns `index.html` only for `GET`/`HEAD` HTML navigations; unknown `/api/*` is a JSON `404`; missing `/assets/*` is a real `404`.

### Rendering and XSS
- **Plain text everywhere** (no `dangerouslySetInnerHTML`). If rich text is ever added, sanitize with DOMPurify and reject `javascript:` URLs.
- **Allowlisted links only:** a link becomes clickable (`rel="noopener noreferrer"`) only after `lib/links.ts` re-checks it with the same rule as the backend, tested against the same fixtures.
- **Nicknames** are plain text and may change; never key caches or UI state on them.

### Headers, CSP, and caching
- **CSP and page headers** are set by `helmet` in Express (static policy, no nonces needed for a Vite build): `default-src 'self'`, no inline scripts or styles, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `connect-src 'self'`. `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`. Tailwind compiles to a stylesheet, so no inline styles are required.
- **Caching:** `/assets/*` immutable; `index.html` `no-cache`; authenticated API responses `no-store`. Cloudflare must obey these (see [`deployment.md`](./deployment.md)).
- **No HTML-rewriting edge features** (Rocket Loader, email obfuscation, analytics beacon, auto-minify rewriting): they conflict with the CSP.

### Build and config
- **No secrets in the bundle:** anything prefixed `VITE_` is public by definition; the app needs none beyond non-secret values. The frontend never holds the Supabase keys and never imports Supabase.
- **Environment-agnostic build:** the SPA calls the relative path `/api`, so one build works in any environment.
- **Source maps** are not shipped to production. Build with `npm ci`.
- **Stay patched:** run `npm audit` and Dependabot; re-check Node.js, Express, React Router, and Vite advisories before each deploy.

### Frontend tests
- Fragment handling: the token is removed from the address bar, never appears in any request URL, and stays out of web storage.
- `?next=` rejects external, protocol-relative, and scheme URLs.
- Route guards redirect signed-out, pending, and wrong-role users.
- Text rendering never produces HTML; only allowlisted links become clickable (shared fixtures).
- No credential is ever written to `localStorage` or `sessionStorage`.
- The API client reaches only its fixed endpoints.
- Due-date display converts Unix timestamps (seconds) into the viewing user's saved timezone (including different users in different timezones and daylight-saving transitions), and Settings timezone updates reflect in displayed due dates.
- Account deletion confirmation popup clearly communicates deletion consequences before calling `DELETE /auth/me`.

---

## 3. Deployment

*(Public repo, GitHub Actions, Render, Cloudflare, Supabase. Implementation details are in [`deployment.md`](./deployment.md).)*

### Repository and licensing
- Public, MIT-licensed for **code only**; the `README` and `LICENSE` say deployed instances and data are not covered.
- **No secrets in the repo, ever.** `.gitignore` excludes `.env*` except `.env.example`, which holds names and obviously fake placeholders. Seed and fixture data is fake only.
- GitHub secret scanning with push protection; `betterleaks` as a pre-commit hook and `gitleaks` in CI (betterleaks is the maintained successor for local use, but only gitleaks has a GitHub Action); CodeQL (including `actions`) and `zizmor` on workflows; findings block merges. A secret that touched git history is treated as compromised and rotated.
- This document lists deferred weaknesses publicly. Acceptable for a demo; not for real student data.

### CI/CD (GitHub Actions)
- `main` and `dev` are protected: PRs required, required status checks, no force-push, CODEOWNERS review.
- Workflows start with `permissions: {}`; each job grants only what it needs. Never use `pull_request_target`, `workflow_run`, or unguarded `issue_comment` with secrets. Require approval for runs from all external contributors.
- Pin third-party actions to commit SHAs (check `impostor-commit` with zizmor); Dependabot updates them with a `cooldown`. `actions/checkout` uses `persist-credentials: false`; pass context through `env:`, not interpolated into `run:`.
- GitHub **Environments**: `staging`, `production` (required reviewer), and a no-reviewer `maintenance` environment limited to `main` for scheduled cleanup. Each holds only its own secrets.
- Required checks on every PR: lint (with `eslint-plugin-security`), typecheck, tests, `gitleaks`, `npm audit`, CodeQL, `zizmor`, the RLS check against a throwaway Postgres, and the version-drift check (`.nvmrc` = `render.yaml` `NODE_VERSION` = Stack table). High and critical findings block. Never echo secrets in logs.
- **Migrations run from CI** (`migrate` job), never on pull requests, and must be backward-compatible (see [`database.md`](./database.md)). Application deployment must explicitly depend on successful migrations; a failed migration blocks deployment.

### Render (hosting)
- One **free web service per environment**, serving as a **public demo/test environment** rather than production-grade hosting (paid plans are optional when needed, not a prerequisite for the demo, and no availability or automatic backups are promised beyond free-plan limits). Deploys must be gated on CI and successful migrations (do not rely solely on `autoDeployTrigger: checksPass` to guarantee migration completion; a deploy hook, if used, runs only after `migrate` succeeds, subject to production approval gates). **Pull-request previews are off** (`previews.generation: off` in `render.yaml`). Render builds with `npm ci`; consider `--ignore-scripts`.
- Free-tier behavior to design around: spins down after 15 minutes idle (cold start about a minute); no persistent disk, no shell, no one-off jobs, SMTP ports blocked; do not add keep-alive pings.
- **The `onrender.com` URL is disabled** (`domains` + `renderSubdomainPolicy: disabled` in `render.yaml`) so the origin is reachable only through Cloudflare; dashboard-only settings (such as secret files and initial DNS/TLS setup) are documented separately.
- Rollbacks do not revert the database, and the free tier keeps only a couple of rollback points: another reason migrations are backward-compatible.

### Cloudflare (edge)
- All hostnames are proxied (free plan): DDoS absorption, Free Managed Ruleset WAF (confirm it is on), bot filtering. SSL/TLS **Full (strict)**, Always Use HTTPS, minimum TLS 1.2. Cloudflare Registrar holds the domain (at-cost, WHOIS redaction, DNSSEC, transfer lock).
- **Origin lock:** Cloudflare's Transform Rule overwrites (`Set`) `X-Origin-Auth` to the secret value on every request rather than trusting or appending client-supplied values; `originLock.ts` rejects any request with a missing, forged, or duplicate/invalid header (constant-time compare) before routing. This replaces IP allowlists and mutual TLS, which Render's free tier cannot do. Rotate the secret on suspected exposure, and verify rule behavior on staging.
- **Caching:** cache `/assets/*` (immutable); `index.html` no-cache; cache-bypass rule for `/api/*`; no "Cache Everything".
- **Rate limit:** the free plan allows **one** rule; spend it on `/api/auth/*`. The Postgres limiter covers everything else. Keep Under Attack mode as an emergency lever; leave Bot Fight Mode off until tested on staging.
- **Off:** Rocket Loader, Mirage, Email Address Obfuscation, injected analytics, and Cloudflare's HSTS setting.
- **Staging is gated by Cloudflare Access** (free for up to 50 users; one-time PIN to named testers). CI's smoke test uses an Access service token stored as a `staging` Environment secret and restricted strictly to `/api/health`—it must not grant access to other staging pages or routes. The `main` ("production") demo deployment is public.
- **Account security:** MFA (hardware key preferred), scoped API tokens (no Global API key). Control of DNS is control of the app. Email authentication records (SPF/DKIM/DMARC) are DNS-only.

### Environments
- Staging and production never share a Supabase project, secrets, Render service, GitHub Environment, or email API key.
- **Staging uses fake data only** and never restores production data. **Staging cannot email real people:** use a sandbox sender or recipient allowlist.
- Staging deploys from `dev`; the public live demo environment deploys from `main` after reviewer approval for migrations.

### Secrets
- **Render runtime secrets** (secret files on Render, read through `*_FILE` variables, not environment variables, because OWASP advises against env vars for secrets due to child processes, dumps, and logs): `app_runtime` database URL, Supabase secret key, email API key, origin-lock secret, and rate-limit HMAC key. Only non-secrets (`NODE_VERSION`, `APP_ORIGIN`, `SUPABASE_URL`, the publishable key, `*_FILE` paths) are env vars. Runtime secrets are never exposed in the frontend, source repo, build output, CI logs, or unrelated services.
- Render builds see the service environment, so verify on staging that secret files are absent at build time.
- **GitHub Actions workflow secrets** are separate, narrowly scoped secrets held in GitHub Environments (with environment protection and required human approval on `production`) specifically for migrations, maintenance, staging smoke tests, and gated deploy triggers: `app_migrator` DB URL (`migrate`), `app_cleanup` DB URL + Supabase secret key (`maintenance` provider cleanup only), staging Access service token (`staging`), and Render deploy hook URL (if used). GitHub Actions must **not** receive or reuse the application's full runtime secret set (e.g., no `app_runtime`, email API key, origin-lock secret, or rate-limit HMAC key).
- **Least privilege and rotation:** sending-only email API key scoped to the sending domain; one secret per purpose per environment; rotate on a schedule (intervals per secret are in [`deployment.md`](./deployment.md) → Secrets; the monthly reminder workflow issues an email-notified GitHub issue when one is due), on suspected exposure, and when access changes. Rotation is manual on purpose: automating it would need a CI credential powerful enough to change the secrets. `originLock.ts` accepts a current and an optional next secret so the Cloudflare rule can be changed without downtime. [`deployment.md`](./deployment.md) holds the secrets inventory and the leak runbook. Render has no secret-read audit on the free plan, so limit who can open the dashboard and use MFA.

### Database and Supabase
RLS, roles, TLS, and migrations are in [`database.md`](./database.md). Enforcement here: `checkRls.ts` is a required CI check; `app_runtime` has no DDL and **must not have `BYPASSRLS`** (explicit RLS policies are required and must be designed and verified against the real Supabase role configuration during implementation/staging, alongside mandatory SQL ownership checks); direct database access is the admin panel, so limit and MFA-protect production credentials.

### Scheduled cleanup
Runs daily from a GitHub Actions workflow in the `maintenance` environment (details in [`database.md`](./database.md) and [`deployment.md`](./deployment.md)). It performs database and provider-user cleanup only (never Render keep-alive pings, and do not rely on cleanup queries as a guaranteed Supabase availability mechanism). It uses a delete-only database role plus the Supabase secret key for provider cleanup. GitHub may disable scheduled workflows in public repos after about 60 days without repository activity; check this on staging and keep a manual run option.

### Supply chain
- **Minimal dependencies:** every package is attack surface. Prefer platform and standard-library features and small in-repo helpers; justify each new dependency (what it replaces, maintainer, adoption). Dev dependencies count too because they run in CI. No class-name merging libraries.
- Commit lockfiles, install with `npm ci` only, Dependabot (npm and Actions, `target-branch: dev`, `cooldown`), `npm audit` in CI, 2FA on GitHub.
- **Dependabot security updates are hotfixes to `main`.** GitHub opens them against the default branch (`main`), not `target-branch`. They skip the staging soak but still need every required check and CODEOWNERS review. After one merges, sync `main` back into `dev` as described in [`agent_workflow.md`](./agent_workflow.md) → Branch flow, so no branch reintroduces the vulnerable version.
- Keep Node.js, Express, React Router, and Vite on patched releases.

### Email infrastructure
SPF, DKIM, and DMARC on the sending domain before sending to anyone outside the team (DNS-only records). Supabase sends login codes through **Resend.com custom SMTP** (see [`auth.md`](./auth.md)); notification emails go through the Resend.com HTTPS API. Staging uses separate keys and the recipient restrictions above.

### Deployment checks
- Post-deploy smoke test: `/api/health` returns 200 through Cloudflare (staging sends the Access service token) and HSTS is present.
- Verify once per environment (checklist in [`deployment.md`](./deployment.md)): failed migrations block application deployment; the staging Access service token reaches `/api/health` but is blocked on other staging pages/routes; Cloudflare overwrites `X-Origin-Auth` and the origin rejects missing, forged, and duplicate headers; the `onrender.com` URL is off; a forged `CF-Connecting-IP` has no effect; logs show real visitor IPs; Cloudflare cache behavior for `index.html` and `/api/*`; separation of Render runtime secrets and GitHub workflow secrets.

---

## Deferred / Out of Scope for This MVP

Revisit before any real classroom use:
- Legal and privacy compliance for minors and education records, a privacy policy and ToS, and defined retention and backup-deletion windows.
- Scrubbing real names from message bodies and grade feedback when a student is anonymized.
- Step-up re-authentication (fresh code) before account deletion.
- Email bounce/complaint webhooks and a suppression list; separate sender streams for login and notification email.
- A report-abuse path; teacher verification or per-teacher class/invite caps.
- An incident-response plan.
- A privacy statement covering Cloudflare, Render, Supabase, and **Resend.com** as processors and disclosing that other users' free-text content may continue to contain identifying information about a deleted user; tuning Cloudflare WAF and rate rules beyond free defaults.
- Email change and account recovery flows.
- Binding sessions to IP/User-Agent, and a "my active sessions" page.
- CAPTCHA on code requests (stretch goal; app-side rate limiting remains the primary current control).
- Automated alerting for unexpected secret access and invalid-code spikes (manual checks are the MVP substitute).
- Paid hosting tiers (always-on instance, backups, private networking) and a database network allowlist.
