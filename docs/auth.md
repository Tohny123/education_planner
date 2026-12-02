# Authentication

Source of truth for how users sign in, register, stay signed in, and delete their account, plus the Supabase Auth settings this depends on. What users experience is in [`education_planner.md`](./education_planner.md) → Accounts; tables are in [`database.md`](./database.md); endpoints are in [`structure.md`](./structure.md) → API surface; cross-cutting security rules (CSRF, rate limits, logging) are in [`security_plan.md`](./security_plan.md).

Contents: [Overview](#overview) · [Sign-in flow](#sign-in-flow) · [Sessions](#sessions) · [Account deletion](#account-deletion) · [The adapter](#the-auth-adapter) · [Supabase Auth settings](#supabase-auth-settings) · [Rules](#rules) · [Tests](#required-tests)

---

## Overview
- **Typed email codes, not links.** The user enters their email, receives a 6–8 digit code, and types it in. Nothing sensitive is ever in a URL, so there is no login-CSRF-by-link problem and no email scanner can burn a code.
- **Supabase Auth owns the email and the code.** It generates, emails, stores, and verifies codes, and it is the **only** place the email address is stored.
- **We own the sessions.** After a code is verified we issue our own Express session cookie and discard the Supabase session. Our `sessions` table, cookie, and expiry rules stay in our control and independent of the provider.
- **Provider calls go through one adapter** (below), so core logic never imports the Supabase library.
- **No `GET` under `/auth`.** Auth requests are `POST`/`PATCH`/`DELETE` with JSON bodies. Nothing is carried in query strings.

## Sign-in flow

```
POST /auth/request-code {email}                → always the same response
POST /auth/verify {email, code}                → signed in | pending (needs onboarding)
POST /auth/register {role, timezone, nickname?} → creates account, signed in
```

1. **Request code.** Takes only an email (`trim().toLowerCase()`). The response body and timing are identical whether the email is new, existing, or either role. The response is sent first; the call to Supabase happens afterwards. The adapter calls Supabase with `shouldCreateUser: true` (with `false`, Supabase answers `422 otp_disabled` for unknown emails, which would reveal which emails have accounts).
2. **Verify.** The adapter checks the code with Supabase (consumed there; a code works once). We then look up `users` by `auth_user_id`:
   - **Existing, not deleted:** issue a full session. Sign in complete.
   - **No `users` row:** issue a **pending session** (see Sessions) and respond `onboarding_required`. The pending session proves only "this browser controls this email".
   - Either way, the adapter immediately ends the unused Supabase session (admin sign-out) so no provider token lingers.
3. **Register.** Requires a pending session. Takes `role`, a validated IANA `timezone` identifier, and an optional `nickname` (generated if omitted). In **one transaction** create `users` + the role profile row, convert the pending session into a fresh active one, and respond signed in. A nickname conflict (against existing users or an active 21-day nickname reservation) returns `409 nickname_taken` and leaves the pending session intact so the user can try another name.
4. **Who am I & Settings updates.** `POST /auth/session` (read-only, no side effects; there is deliberately no GET) returns the user's role, nickname, and saved `timezone`, or `onboarding_required` for a pending session. The email is not returned. `PATCH /auth/me` (requires an active session) updates the user's nickname (rate-limited, enforcing the 21-day reservation while allowing the original owner to reclaim) and/or saved IANA `timezone`.
5. **One account per browser.** Verify and register delete whatever session the request already carries before issuing the new one, whether it is the same user or a different one. This is per browser (cookie jar), not per physical device.
6. **Sign out.** `POST /auth/logout` deletes the session; `{all: true}` deletes every session for the user. The response sends `Clear-Site-Data: "cookies", "storage"`.

Errors are uniform: an invalid, expired, or already-used code all return one generic error. Rate limits (per IP and per email, plus a per-email cooldown) apply to request-code and verify (see [`security_plan.md`](./security_plan.md)). Supabase also limits per-user (60-second cooldown) but sees only Render's IP, so **our Postgres-backed limiter is the primary control**.

## Sessions

| Property | Value |
|---|---|
| Cookie | `__Host-sid`; `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain` |
| Token | 256-bit random (`randomBytes(32)`, base64url); only the SHA-256 hash is stored |
| Active session lifetime | 7 days absolute, 8 hours idle (`last_seen_at` refreshed at most every 5 minutes) |
| Pending session lifetime | about 15 minutes, usable **only** for `POST /auth/register`, `POST /auth/session`, and `POST /auth/logout` |
| Fixation | Every sign-in and register issues a brand-new token |
| Accepted from | The cookie only (never a header, query, or body) |

`requireAuth` resolves the session, user, role, and profile id in one query and requires an unexpired **active** session and `users.deleted_at IS NULL`. Pending sessions are rejected by every other route.

Deliberate deviations from OWASP session guidance: the idle timeout (8 hours) is far above the 15–30 minute low-risk range because re-authenticating costs an email round trip, and the cookie is `SameSite=Lax` rather than `Strict` so links in notification emails arrive signed in. CSRF is covered by the layered checks in [`security_plan.md`](./security_plan.md).

## Account deletion
`DELETE /auth/me` requires an active session (step-up reauthentication is not required in the MVP; the frontend shows a confirmation popup explaining deletion consequences as a UI safeguard, not an authentication factor). It runs the transaction described in [`database.md`](./database.md) → Data lifecycle, then calls the adapter's `deleteUser`. A failed provider deletion is retried by the cleanup job. Deleting an account deletes all of the user's sessions. The deletion test must search the `auth` schema, including the audit log table, for the old email (see Tests).

## The auth adapter

```ts
// backend/src/auth/authProvider.ts
export type AuthProvider = {
  requestCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<{ providerUserId: string; email: string }>;
  getEmail(providerUserId: string): Promise<string>;
  deleteUser(providerUserId: string): Promise<void>;
  purgeUnverifiedUsers(olderThan: Date): Promise<number>;
};
```

- `verifyCode` maps every provider error to our own error types (`invalid_code`, `expired_code`, `rate_limited`), so provider details never reach callers or responses.
- `getEmail` is how notification emails find a recipient address; emails are never stored in our tables.
- `backend/src/auth/providers/supabaseAuthProvider.ts` is the **only** file that imports `@supabase/supabase-js`. An ESLint `no-restricted-imports` rule enforces this. The frontend never imports it.
- Tests use an in-memory fake provider (`backend/src/auth/providers/fakeAuthProvider.ts`).
- The Supabase client is created per call with `persistSession`, `autoRefreshToken`, and `detectSessionInUrl` all **off**, and is never shared across requests (no leaking state between users).
- Key use: the **publishable key** for request/verify; the **secret key** only for admin calls (`deleteUser`, sign-out, purge), read only inside the provider module.
- App code never runs SQL against the `auth` schema.
- **Portability caveat:** the adapter keeps core logic stable, but switching providers still means migrating users by matching `auth_user_id` to email.

## Supabase Auth settings
Tracked as a checklist per environment (staging and production are separate projects):

- [ ] **Resend.com email delivery** enabled through custom SMTP; **email OTP** enabled; sign-ups allowed (needed for auto-creation).
- [ ] **OTP length** 6–8 digits; **OTP expiry** set to 10–15 minutes (the default is 1 hour).
- [ ] **Email templates:** both **Magic Link** and **Confirm signup** show `{{ .Token }}` (the code) and contain no link. New users may be sent the Confirm-signup template, existing users the Magic-Link one, so both must be correct. Plain wording: the code, "ignore this if you did not ask for it".
- [ ] **Resend.com custom SMTP** configured in Supabase (Supabase's built-in sender is heavily limited); sender `no-reply@` on our domain with SPF, DKIM, DMARC. Use separate staging and production Supabase/Resend credentials.
- [ ] **Rate limits** reviewed (email send rate, OTP per hour); note they are shared per IP and Render's IP is shared.
- [ ] **CAPTCHA / bot protection** left off for the MVP (deferred as a stretch goal); our app-side Postgres-backed rate limiter remains the primary current control alongside the Cloudflare rate-limit rule on `/api/auth/*`.
- [ ] **Session settings** irrelevant (we discard Supabase sessions), but disable multiple-session features and keep JWT expiry short.
- [ ] **MFA** on the Supabase account owning these settings.

## Rules
- Never log emails, codes, tokens, or cookies.
- Codes are 6–8 digits and rely on short expiry, single use, and rate limits for brute-force protection; they are not tokens of the 256-bit class.
- Unverified Supabase users are likely created at **request** time (as unconfirmed rows). The cleanup job purges unverified and never-onboarded users older than a day.
- Do not call Supabase from request handlers before sending the response on request-code (timing uniformity).
- Verify on staging (see [`deployment.md`](./deployment.md) → Staging verification): when unverified users appear, the admin sign-out call, OTP expiry limits, and which template new users receive.

## Required tests
- Request-code response body and timing class are identical for new, existing, and either-role emails.
- Verify: wrong, expired, and reused codes return the same generic error; a code works exactly once, including under concurrent attempts.
- A pending session cannot reach any route except register, session, and logout.
- Register & profile update: invalid timezone is rejected on onboarding and `PATCH /auth/me`; valid timezone update persists; nickname conflict (including an active 21-day reservation held by another user) returns `409`, creates no `users` row on register, and leaves the pending session usable.
- One session per browser: signing in with a request that already carries a session deletes the old row (same and different user).
- Sessions: idle and absolute expiry enforced server-side; a session id sent in a header, query, or body is ignored; logout sends `Clear-Site-Data`.
- Tokens are 32 random bytes, only hashes are stored, and the raw token appears in no log line (the test captures and searches logs).
- No `GET` handler exists under `/auth` (route-table assertion).
- Deletion: after `DELETE /auth/me` no table in `public` contains the old email (there is none), the provider fake recorded `deleteUser`, and on staging a search of the `auth` schema and its audit log finds no trace of the email.
- Import boundary: lint fails if anything other than the Supabase provider module imports `@supabase/supabase-js`.
