# Database

Source of truth for the schema, RLS and database roles, Supabase project setup, migrations, and data lifecycle. Product behavior is in [`education_planner.md`](./education_planner.md); sign-in and the Supabase Auth settings are in [`auth.md`](./auth.md); technology versions are in [`structure.md`](./structure.md) → Stack; general security rules are in [`security_plan.md`](./security_plan.md).

Contents: [Principles](#principles) · [Schema](#schema) · [RLS and roles](#rls-and-database-roles) · [Supabase project setup](#supabase-project-setup) · [Migrations](#migrations) · [Data lifecycle](#data-lifecycle) · [Free-plan caveats](#free-plan-caveats)

---

## Principles
- **Postgres only.** Supabase hosts the database. The public Data API (PostgREST) is **disabled**, and nothing in the browser talks to the database. Only the Express backend connects, over a direct Postgres connection with TLS verification.
- **Minimal identity data.** Our tables hold a nickname, a role, and a saved timezone. **There is no email column.** The email lives only in Supabase Auth (`auth.users`) and is fetched through the auth adapter when a notification needs to be sent through **Resend.com** (see [`auth.md`](./auth.md)).
- **IDs, never nicknames.** Every key and foreign key is a random UUID (`gen_random_uuid()`). Nicknames are display data and may change at any time.
- **Constraints do the safety work.** Uniqueness, length limits, and checks are enforced by the database as well as by Zod, so a bug in one layer cannot corrupt data.
- **RLS on every table**, with explicit policies for `app_runtime` (no `BYPASSRLS`) and no policies for `anon` or `authenticated` (see below).

## Schema

All `id` columns are `uuid` primary keys with default `gen_random_uuid()`. Timestamps are `timestamptz` (UTC), except assignment `due_at`, which is stored as an integer Unix timestamp in seconds (`bigint`) representing a specific instant.

| Table | Columns | Constraints and notes |
|---|---|---|
| `users` | `id`, `auth_user_id`, `role` (`teacher` \| `student`), `nickname`, `timezone`, `deleted_at` (nullable), `created_at` | `auth_user_id` unique (the Supabase Auth user id, a soft link, **not** a foreign key into the `auth` schema). Unique index on `lower(nickname)`. User-chosen/generated nicknames are 3–32 characters; system-generated `Deleted-User-{id}` placeholders are exempt from that limit. `timezone` stores a validated IANA timezone identifier. No email column |
| `nickname_reservations` | `id`, `user_id` (nullable), `nickname`, `reserved_until`, `created_at` | `user_id` FK → `users` (`ON DELETE SET NULL`). Unique index on `lower(nickname)`. Created/updated inside the rename transaction for the **previous** nickname only (`user_id` = renaming user, `reserved_until = NOW() + interval '21 days'`); never blocks the new nickname for its owner. Registration and rename checks reject matches where `reserved_until > NOW()` unless `user_id` equals the renaming user (allowing only the original owner to reclaim it; if `user_id` is `NULL`, no one may claim it until expiry) |
| `teachers` | `id`, `user_id`, `created_at` | `user_id` unique FK → `users` |
| `students` | `id`, `user_id`, `created_at` | `user_id` unique FK → `users` |
| `sessions` | `id`, `auth_user_id`, `user_id` (nullable), `status` (`pending` \| `active`), `token_hash`, `expires_at`, `last_seen_at`, `created_at` | `token_hash` unique. `pending` rows have `user_id` NULL (verified email, onboarding not finished); `active` rows require `user_id` (`CHECK`). Role, timezone, and profile ids are resolved by joining `users` / `teachers` / `students`, never copied here |
| `classes` | `id`, `teacher_id`, `name`, `description`, `created_at` | FK → `teachers`. No archive column and no delete endpoint |
| `class_invites` | `id`, `class_id`, `join_code`, `invite_token`, `expires_at`, `created_at` | `class_id` **unique** FK → `classes` (one invite per class). `join_code` text, `CHECK (join_code ~ '^[0-9]{10}$')`, unique (stored as text to keep leading zeros). `invite_token` unique. `expires_at` NOT NULL and `CHECK (expires_at <= created_at + interval '14 days')` |
| `enrollments` | `id`, `class_id`, `student_id`, `enrolled_at` | FKs → `classes`, `students`. Unique `(class_id, student_id)`. Invite redemption uses `INSERT … ON CONFLICT DO NOTHING` so concurrent attempts never create duplicate enrollments |
| `announcements` | `id`, `class_id`, `title`, `body`, `created_at`, `updated_at` | FK → `classes` |
| `assignments` | `id`, `class_id`, `title`, `description`, `grading_style` (`ungraded` \| `pass_fail` \| `points`), `max_points` (nullable numeric), `due_at` (nullable bigint Unix timestamp in seconds), `status` (`draft` \| `published`), `created_at`, `updated_at` | `CHECK`: `max_points > 0` when `grading_style = 'points'`, otherwise NULL (allows any positive maximum, including `1`) |
| `grades` | `id`, `assignment_id`, `student_id`, `status` (`graded` \| `missing` \| `excused`), `score_numeric` (nullable), `passed` (nullable), `feedback` (nullable), `updated_at` | Unique `(assignment_id, student_id)`. `CHECK (char_length(feedback) <= 500)`. `missing`/`excused` rows carry no score or `passed` (`CHECK`). Consistency with the assignment's grading style and current-enrollment write guard are enforced in `gradeService` |
| `message_threads` | `id`, `teacher_id`, `student_id`, `created_at` | FKs → `teachers`, `students`. **Unique `(teacher_id, student_id)`**. No `class_id`. Created with `INSERT … ON CONFLICT DO NOTHING` on the first send |
| `messages` | `id`, `thread_id`, `body`, `email_delivery_status` (`pending` \| `sent` \| `failed`), `email_status_updated_at`, `created_at` | FK → `message_threads`. `CHECK (char_length(body) <= 2000)` |
| `rate_limits` | `key` (primary key), `count`, `window_resets_at` | Backing store for `rateLimit.ts`. `key` is `<rule>:<scope>:<subject>`, for example `request-code:email:<hmac>`, `join:user:<user id>`, `message:thread:<thread id>`. Subjects that are emails or IPs are stored as an **HMAC-SHA-256** (keyed with the `rate-limit-hmac-key` secret), never raw and never a plain hash. IPv6 addresses are reduced to their `/64` prefix before hashing; IPv4 uses the full address. Rows are created and incremented with one atomic upsert |

Notes:
- `class_invites` rows are **ephemeral**: hard-deleted on revoke, on regenerate (delete + insert in one transaction), and on expiry (cleanup job). Lookups always check `expires_at > NOW()` so an expired but unpurged invite never works.
- `nickname_reservations` rows hold previous nicknames for 21 days after a rename, linked to `user_id` so the original owner can reclaim the nickname during that window while other users are blocked. Lookups always check `reserved_until > NOW()` so an expired-but-unpurged reservation does not block reuse after 21 days; if the original owner reclaims the nickname or an expired reservation exists for a newly claimed nickname, that reservation row is removed or overwritten atomically in the transaction.
- Join codes are stored in plaintext because teachers must be able to re-display them. This is acceptable because they expire within 14 days, are deleted on revoke, and only work for authenticated users under a rate limit.
- Drizzle schema modules map 1:1 to these tables (see [`structure.md`](./structure.md) → Repo layout).

## RLS and database roles

- **RLS is enabled on every table in `public`**, and there are **no policies for `anon` or `authenticated`**. Even if the Data API were switched on by mistake, those roles would see nothing.
- `backend/scripts/checkRls.ts` runs in CI against a throwaway Postgres with the migrations applied and **fails if any table lacks RLS**. (Drizzle-created tables default to RLS off.)
- Roles (created once, by hand, in the Supabase SQL editor; the statements live in `backend/db/roles.sql` for reference):

| Role | Used by | Rights |
|---|---|---|
| `app_runtime` | The running Express service | `SELECT/INSERT/UPDATE/DELETE` on the app tables. **No DDL.** **Must not have `BYPASSRLS`:** use explicit RLS policies for `app_runtime` only. The exact RLS policies must be designed and verified against the real Supabase role configuration during implementation and staging. RLS is defense-in-depth and does **not** replace mandatory SQL ownership, enrollment, and published-assignment checks in backend queries |
| `app_migrator` | The CI `migrate` job only | DDL on `public`. Never given to the running service |
| `app_cleanup` | The scheduled cleanup workflow | `DELETE` (and the `SELECT` needed to find rows) on `sessions`, `rate_limits`, `class_invites`, `nickname_reservations`, and `UPDATE`/`SELECT` on `users` for the deletion-retry list. Nothing else |

- Connection strings: `sslmode=verify-full` with the Supabase CA (or `require` at minimum if verification cannot be configured; record which). One connection string per role, each stored as its own secret (see [`deployment.md`](./deployment.md) → Secrets).
- The `auth` schema belongs to Supabase. **App code never reads or writes it with SQL.** All access goes through the auth adapter ([`auth.md`](./auth.md)).

## Supabase project setup

One project per environment (`staging`, `production`). Never share a project, password, or key between them.

1. Create the project; choose a strong generated database password and store it in the password manager, not in the repo.
2. **Settings → API / Data API:** disable the Data API. Do not expose `public` through PostgREST.
3. Apply migrations from CI (never by hand), then create the three roles and grant only what the table above lists.
4. Confirm RLS is on for every table (`checkRls.ts` against the real project, once).
5. Copy the **direct connection** string for each role into the matching secret. Render's outbound addresses are shared and there is no network allowlist on the free plan, so security rests on TLS verification, least-privilege roles, strong passwords, and RLS.
6. Configure Supabase Auth as listed in [`auth.md`](./auth.md) → Supabase Auth settings.
7. Enable MFA on the Supabase account. Direct database access is the admin panel: limit who holds production credentials and avoid ad hoc production queries.

## Migrations

- **Drizzle migrations** live in `backend/src/db/migrations/`, generated by `drizzle-kit` and committed. Never edit an applied migration; add a new one.
- Migrations run **from CI** in the `migrate` job (see [`deployment.md`](./deployment.md)), using the `app_migrator` connection string held as a GitHub Environment secret. Staging migrates on pushes to `dev`; production migrates on pushes to `main` after reviewer approval. They never run on pull requests.
- **Backward-compatible only.** The previous app version must keep working against the new schema, because Render rollbacks do not revert the database. Use expand → migrate → contract across separate releases for renames and drops.
- Take a manual `pg_dump` before any risky production migration (the free plan has no automatic backups).
- Forbid `sql.raw` with user-controlled input everywhere.

## Data lifecycle

| Data | Created | Removed |
|---|---|---|
| `sessions` (pending) | After a verified code for a new email | On register, on expiry (~15 min), or by cleanup |
| `sessions` (active) | On sign-in or register | Logout, expiry (7 days absolute / 8 hours idle), account deletion, or cleanup |
| `class_invites` | Teacher creates or regenerates | Revoke, regenerate, expiry (cleanup), class removal |
| `nickname_reservations` | On nickname rename (previous nickname, 21-day TTL) | Expiry (cleanup), reclaim by original owner, or when superseded after expiry |
| `rate_limits` | On any limited request | Expiry (cleanup) |
| Anonymized `users` row | Account deletion | Kept (the row stays so grades, messages, and enrollments keep a stable owner); the teacher's own data is deleted, see below |
| Supabase Auth user (holds the email) | At the first code request for an email | Account deletion, or the cleanup job for unverified or never-onboarded users |

**Account deletion** (executed by `authService`, behavior described in [`education_planner.md`](./education_planner.md) → Accounts):
1. In **one DB transaction**: set `nickname` to `Deleted-User-{id}` (exempt from the 3–32 character user-nickname limit), set `deleted_at`, delete all `sessions` for the user. For a **teacher**, also explicitly delete their messages, message threads, grades, assignments, announcements, enrollments, invites, and classes, in dependency order. Anonymization is an `UPDATE`, so `ON DELETE CASCADE` never fires and the deletes must be explicit.
2. After the transaction commits, call the adapter's `deleteUser` to remove the email from Supabase Auth. If that call fails, the user is already anonymized and the cleanup job retries it.
3. Re-registering later creates a **new** `users` row; it never revives the anonymized one.

Known limitation (accepted for the MVP): other users' free-text content (such as message bodies and grade feedback) may continue to contain identifying information about a deleted user and is not scrubbed when a user is anonymized. This limitation must be disclosed in the privacy statement, retention documentation, and deletion confirmation popup.

**Cleanup job** (`backend/src/jobs/cleanup.ts`, run daily by the maintenance workflow, see [`deployment.md`](./deployment.md)): delete expired and stale pending `sessions`, expired `rate_limits`, expired `class_invites`, expired `nickname_reservations` (`reserved_until <= NOW()`); through the adapter, purge unverified and never-onboarded Supabase users and retry failed provider deletions.

## Free-plan caveats

- **Pausing:** a free project pauses after about a week of low activity. Scheduled maintenance performs cleanup only (never Render keep-alive pings); even if cleanup queries incidentally count as activity, do not treat or rely on that as a guaranteed Supabase availability mechanism. A paused project fails requests until resumed manually in the dashboard (see [`deployment.md`](./deployment.md) → Runbooks).
- **Two active projects maximum:** exactly staging + production. No spare project for experiments.
- **No automatic backups:** `pg_dump` manually before risky migrations; keep dumps encrypted and short-lived, and never restore production data into staging.
- **Short log retention** (about a day): do not rely on Supabase logs for audit; our structured app logs (IDs only) are the audit trail.
- **No network allowlist** usable with Render's shared outbound addresses: see Supabase project setup, step 5.
- `pg_cron` may not be available on the free plan (unconfirmed); the scheduled GitHub workflow is the supported route.
