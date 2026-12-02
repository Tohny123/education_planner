# Roadmap

Milestones for the MVP, in order. Each has a goal, scope, and **exit criteria** (what must be true before moving on). There are no time estimates or dates: a milestone is done when its exit criteria are met. Scope follows [`education_planner.md`](./education_planner.md); technology is in [`structure.md`](./structure.md) → Stack; unverified platform assumptions are in [`deployment.md`](./deployment.md) → Staging verification checklist.

| # | Milestone | Depends on | Is done? |
|---|---|---|---|
| 0 | Accounts, repo, and skeleton | none | No |
| 1 | Services talking to each other | 0 | No |
| 2 | Auth, final schema, and basic app | 1 | No |
| 3 | Full features (functional UI) | 2 | No |
| 4 | Polish and design | 3, finished Figma designs | No |
| 5 | Hardening and tester launch | 4 | No |

**Is done?** values: `No`, `In progress`, or `Yes`. Only a human sets `Yes`, after checking every exit criterion of that milestone. Agents read this column to know where the project stands and never mark a milestone done themselves. Work on a milestone starts only when the milestones it depends on are `Yes` (Figma designs can run ahead of this).

Figma design work can run in parallel from Milestone 2 onward so Milestone 4 is not blocked.

Ground rules for every milestone:
- Tests and security rules land **with** each feature, not in a final pass.
- Anything not in the planner goes to its out-of-scope list or waits until after launch.
- When a milestone reveals that a doc is wrong, fix the doc in the same change (see [`AGENTS.md`](./AGENTS.md)).

---

## 0. Accounts, repo, and skeleton
**Goal:** everything that has lead time or is tedious to retrofit exists before real code.
- Domain registered at Cloudflare; Cloudflare, Render, Supabase (two projects, one per environment), GitHub, and Resend.com accounts created with MFA.
- Resend.com sending domain verified (SPF, DKIM, DMARC). DNS propagation and provider approval can take days, so start here.
- Repo created with MIT license, `.gitignore`, `.env.example`, branch protection, CODEOWNERS, Dependabot, the docs, and empty `frontend/` and `backend/` packages with lint, typecheck, and test scripts.
- `ci.yml` running (lint, typecheck, tests, `gitleaks`, CodeQL, `zizmor`, version-drift check).

**Exit:** a pull request runs all required checks green on an empty app.

## 1. Services talking to each other
**Goal:** a thin vertical slice proves every platform works together, and the unverified assumptions get answered early.
- Express serves a placeholder Vite page and `GET /api/health` from Render, on staging and production, behind Cloudflare (origin-lock header, Access on staging, cache rules).
- Backend connects to Supabase with the least-privilege roles; one real migration applied **from CI**; `checkRls.ts` passing.
- A trivial write and read through Drizzle (a throwaway test table, removed afterwards) proves database updates work end to end from the browser.
- Secret files read via `*_FILE` variables; cold start behavior observed.
- Work through the whole staging verification checklist and **record each answer in the docs** (migration-before-deploy gating, header chain, origin-lock overwrite, health-check token scope, secret files at build time, `NODE_VERSION` resolution, Cloudflare caching, scheduled cleanup behavior, `app_runtime` explicit RLS without `BYPASSRLS`).

**Exit:** the checklist is complete (or each failed item has a chosen fallback), and a deploy from `dev` to staging is gated on CI passing and migrations succeeding (a failed migration blocks deployment). Surprises found here may change the docs; better now than in Milestone 3.

## 2. Auth, final schema, and basic app
**Goal:** the two account types work and a teacher can make a class that a student joins.
- **Database finalized:** all tables, constraints, and indexes from [`database.md`](./database.md) migrated (including `nickname_reservations`, `users.timezone`, and explicit RLS policies for `app_runtime` without `BYPASSRLS`), even for features not built yet, so later milestones only add code.
- **Auth complete** ([`auth.md`](./auth.md)): request code, verify, onboarding (role, timezone, optional nickname), sessions, logout, Settings updates (rename with 21-day old-nickname reservation and original-owner reclaim; timezone dropdown), delete account (with confirmation popup); adapter plus fake provider; Supabase Auth settings configured on both projects (OTP expiry, both templates showing the code, Resend.com custom SMTP).
- **Cross-cutting backend:** CSRF layers, origin lock (missing/forged/duplicate headers), rate limiter, error handler, logging redaction, access-policy registration, explicit response DTOs, SQL ownership checks alongside RLS.
- **Basic features:** teacher creates a class and an invite (code and link sharing one invite record); student joins (concurrency-safe); rosters; teacher removes a student.
- **Rudimentary frontend:** unstyled but semantic pages for login, onboarding, teacher and student class lists, join, and settings.
- **Tests:** the authorization matrix, auth tests, CSRF, one-session-per-browser, invite tests (code/link invalidation and concurrent redemption), nickname reservation tests, and account deletion (including confirmation popup and a search of the `auth` schema on staging).
- Cleanup job and the daily maintenance workflow running on staging (cleanup only, no Render keep-alive pings).

**Exit:** two testers on staging can sign up as teacher and student, create and join a class, and delete their accounts cleanly, and every required test for the built areas passes.

## 3. Full features (functional UI)
**Goal:** every feature in the planner works, with plain but usable screens. Separating function from polish keeps feature work from waiting on Figma.
- Announcements; assignments (drafts, publish, due dates stored as Unix timestamps in seconds and displayed in each viewing user's saved timezone, grading styles including positive `max_points` down to `1`, settings lock, draft-only deletion); grades (all three statuses, validation, teacher read-only view of historical grades for removed students with edits blocked while unenrolled, student visibility hidden when removed and restored on rejoin); messages (threads visible after enrollment ends, new sends and resends blocked unless currently enrolled, notification email through the Resend.com HTTPS API, status, atomic resend, stale-pending handling).
- Text-input rules everywhere: shared link-blocking validator with its fixture tests on both backend and frontend; nickname rules (including system-generated `Deleted-User-{id}` exemption and 21-day rename reservation with original-owner reclaim).
- All the "states every screen must handle" from [`STYLE.md`](./STYLE.md), including the cold-start loading state and deletion confirmation popup.
- Required tests for each feature as it lands (grading rules, historical-grade access, timezone display across timezones/DST, resend race, post-enrollment messaging restrictions, concurrent thread creation, link fixtures, IDOR on flat routes).

**Exit:** a full scripted walkthrough of the planner works on staging with no known functional gaps, and nothing from the out-of-scope list has crept in.

## 4. Polish and design
**Goal:** the finished look.
- Figma designs finalized.
- Fill the Tailwind theme tokens; restyle `components/ui` primitives through variant props; responsive layouts (phones first); accessibility pass to WCAG 2.2 AA (keyboard, focus, contrast, labels, live regions).
- Copy review against the UI copy rules; empty, error, and loading states designed.
- Check the CSP still holds with the final styles (no inline styles).

**Exit:** the walkthrough passes on a phone and a laptop, an accessibility check finds no blocking issues, and no placeholder UI remains.

## 5. Hardening and tester launch
**Goal:** safe to show to real invited testers.
- Re-run the staging verification checklist and the deployment checks in [`security_plan.md`](./security_plan.md); confirm every required test exists and passes.
- Dependency review (justify each package, prune), `npm audit` clean, Node and framework versions at current patched releases.
- Manual `pg_dump` taken and restore tested on a scratch project; leak runbook rehearsed once (rotate one secret end to end, including the two-place origin-lock rotation), `rotation.json` filled in with today's dates, and the rotation reminder workflow run once to confirm the issue and email arrive.
- Production verified: origin lock, `onrender.com` disabled, WAF and rate-limit rule on, HSTS present, email sender authenticated.
- Short tester notice stating this is a public demo/test environment using pseudonymous test data (no real student or school data may be used), what data is stored, which third parties see traffic, and that other users' free-text content is not scrubbed on account deletion.
- Invite testers; collect feedback; watch logs and email failures for the first week.

**Exit:** testers are using production, nothing on the deferred list turned out to be needed, and open issues are triaged.

---

## Risks to watch
- **Figma timing** is the main schedule risk for Milestone 4; start design during Milestone 2.
- **Free-tier surprises** (Render deploy gating, Supabase pausing, scheduled workflows being disabled) are why Milestone 1 front-loads verification.
- **Scope creep:** see the ground rules above.
- **Email deliverability** (new domain, spam filters) can slow testing; test with real inboxes in Milestone 2.
