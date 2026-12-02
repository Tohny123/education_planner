# Deployment

How the app is built, shipped, and run. Platform choices and version pins are in [`structure.md`](./structure.md) → Stack; the security **rules** behind these steps are in [`security_plan.md`](./security_plan.md#3-deployment); database setup is in [`database.md`](./database.md); Supabase Auth settings are in [`auth.md`](./auth.md). Sample configs below are untested drafts; `<angle brackets>` mark placeholders.

Contents: [Overview](#overview) · [Environments](#environments) · [Render](#render) · [Cloudflare](#cloudflare) · [GitHub Actions](#github-actions) · [Secrets](#secrets) · [Runbooks](#runbooks) · [Staging verification](#staging-verification-checklist)

---

## Overview

> **Public demo/test environment only:** Free-tier Render, Supabase, and Cloudflare host a small public demo/test environment for pseudonymous test data and invited testers, **not** production-grade hosting. No availability SLA or automatic backups are provided beyond free-plan limits (upgrading to paid plans is optional when needed, never a prerequisite for the current demo). **No real student or school data may be used** until legal, privacy, and operational reviews are complete.

```
Browser → Cloudflare (DNS, WAF, cache, Access on staging; overwrites origin-lock header)
        → Render free web service (Express: /api + built SPA)
        → Supabase Postgres (direct connection, TLS) and Supabase Auth (via adapter)
        → Resend.com HTTPS API (message notifications)
GitHub Actions: CI passes → migrate job runs (production waits for approval) → deploy hook runs only if migrate succeeds
                daily maintenance workflow (database and provider-user cleanup only; no Render keep-alive pings)
```

One Render service per environment serves both the API and the static frontend from a single origin, so `SameSite=Lax` and `__Host-` cookies work with nothing relaxed.

## Environments

| | Staging | Production (public demo/test) |
|---|---|---|
| Branch | `dev` | `main` |
| Hostname | `staging.<domain>` | `<domain>` (or `app.<domain>`) |
| Render service | `education-planner-staging` (free) | `education-planner-prod` (free) |
| Supabase project | own project, fake data only | own project, pseudonymous test data only |
| Cloudflare Access | **on** (one-time PIN, named testers; CI service token on `/api/health` only) | off (public demo URL) |
| GitHub Environment | `staging` | `production` (required reviewer) |
| Email (Resend.com) | sandbox / recipient allowlist | real sender |

Never share a Supabase project, secret, service, or key between environments. Two custom hostnames fit Render's Hobby workspace limit of two free custom domains.

## Render

**`render.yaml` (Blueprint)** defines both services:

```yaml
previews:
  generation: off                     # disables PR/branch previews

services:
  - type: web
    name: education-planner-staging
    runtime: node
    plan: free
    branch: dev
    autoDeployTrigger: off            # deploy hook runs only after migrate succeeds
    buildCommand: npm ci && npm run build
    startCommand: npm run start
    healthCheckPath: /api/health
    domains:
      - staging.<domain>
    renderSubdomainPolicy: disabled   # reachable only via Cloudflare / custom domain
    envVars:
      - key: NODE_VERSION
        value: 24                      # must match .nvmrc and structure.md → Stack
      - key: APP_ORIGIN
        value: https://staging.<domain>
      - key: SUPABASE_URL
        value: https://<staging-ref>.supabase.co
      - key: SUPABASE_PUBLISHABLE_KEY
        value: <publishable-key>       # public by design
  - type: web
    name: education-planner-prod
    runtime: node
    plan: free
    branch: main
    autoDeployTrigger: off
    buildCommand: npm ci && npm run build
    startCommand: npm run start
    healthCheckPath: /api/health
    domains:
      - <domain>
    renderSubdomainPolicy: disabled
    envVars:
      - key: NODE_VERSION
        value: 24
      - key: APP_ORIGIN
        value: https://<domain>
      - key: SUPABASE_URL
        value: https://<prod-ref>.supabase.co
      - key: SUPABASE_PUBLISHABLE_KEY
        value: <publishable-key>
```

- **Secrets are not in the YAML or in env vars.** Create them as **secret files** in each service's dashboard (they appear at `/etc/secrets/<filename>`), and point the app at them with `*_FILE` variables (for example `APP_DATABASE_URL_FILE=/etc/secrets/app-database-url`). The `*_FILE` variables themselves are non-secret and can live in `render.yaml`. Rotation = edit the secret file and "Save and deploy". Do not put secrets in env groups.
- **Build:** `npm run build` builds the frontend (Vite) and compiles the backend; `npm run start` starts Express, which serves `/api` and the built SPA (see [`structure.md`](./structure.md)).
- **Configuration in `render.yaml` vs dashboard:** keep supported settings in `render.yaml` per Render's Blueprint spec (`previews.generation: off`, `autoDeployTrigger: off`, `domains`, `renderSubdomainPolicy: disabled`, `healthCheckPath`, and non-secret `envVars` including `*_FILE` paths) to reduce dashboard drift. Note that `renderSubdomainPolicy: disabled` requires at least one custom domain in `domains`. Settings managed in the dashboard—secret file contents (`/etc/secrets/*`), custom-domain DNS verification and Render-managed TLS provisioning, and workspace-level settings—must be documented and applied consistently.
- **Migration-before-deployment gating:** application deployment must explicitly depend on successful database migrations. Do **not** rely solely on Render `autoDeployTrigger: checksPass` to guarantee migration completion. Keep Render auto-deploy **off** and invoke the service's deploy hook (stored as a GitHub Environment secret) from the release workflow **only after** the `migrate` job succeeds (and after required human approval on `production`). If migrations fail, the deploy step must not run. (This orchestration must be verified on staging before claiming it works.)
- **Free-tier behavior:** the service spins down after 15 minutes idle and cold-starts in about a minute. The UI needs a friendly loading state for the first request (see [`STYLE.md`](./STYLE.md)). Free web services share 750 instance hours per workspace per month; a spun-down service does not consume them. Never send keep-alive pings to Render. Do not promise uptime or backups that the free plan does not provide (moving to paid plans is optional later when needed).
- **Rollbacks:** Render can roll back the app, not the database; the free tier keeps only the last two deploys. Rely on backward-compatible migrations ([`database.md`](./database.md)).
- **Logs:** short retention; view in the dashboard. Do not log secrets or emails ([`security_plan.md`](./security_plan.md)).

## Cloudflare

One account, MFA with a hardware key if available, scoped API tokens only.

1. **Registrar:** register the domain at Cloudflare Registrar (at-cost). Turn on WHOIS redaction, DNSSEC, and the transfer lock.
2. **DNS:** `CNAME` for each hostname → the service's Render hostname, **proxied**. No record may reveal anything other than Cloudflare. Email records (SPF, DKIM, DMARC) are DNS-only.
3. **SSL/TLS:** Full (strict); Always Use HTTPS; minimum TLS 1.2. Leave Cloudflare's HSTS **off** (Express sets it).
4. **Origin lock:** a Transform Rule (Modify Request Header) **overwrites** (`Set`) `X-Origin-Auth: <secret>` on every request to the hostname—never trusting a client-supplied value or appending ambiguous values. The same secret is the `origin-lock-secret` secret file on the matching Render service. `originLock.ts` rejects missing, forged, or duplicate/invalid headers. Staging and production use different secrets. Verify on staging before assuming the rule works.
5. **WAF:** confirm the Free Managed Ruleset is on. **One rate-limit rule** on `/api/auth/*`. Bot Fight Mode off until tested.
6. **Cache rules:** cache `/assets/*` (respect origin `Cache-Control`; immutable); `index.html` not cached; bypass for `/api/*`; no "Cache Everything".
7. **Off:** Rocket Loader, Mirage, Email Address Obfuscation, Web Analytics beacon, auto-minify.
8. **Access (staging only):** application covering `staging.<domain>`, policy allows named tester emails (one-time PIN, up to 50 free users). For CI's smoke test, restrict the **service token** and its service-auth Access application/policy strictly to `staging.<domain>/api/health` so it cannot access any other staging pages or routes; store its id and secret as `staging` Environment secrets. Do not put Access in front of `/api/health` on the public `main` demo.
9. **Client IP:** Express reads `CF-Connecting-IP` only after the origin-lock check passes. Confirm the header chain on staging (see checklist).

## GitHub Actions

All workflows: top-level `permissions: {}`, per-job grants, actions pinned to SHAs, `persist-credentials: false`, no `pull_request_target`.

| Workflow | Trigger | Does |
|---|---|---|
| `ci.yml` | every PR and push | install (`npm ci`), lint, typecheck, tests (with a throwaway Postgres service for `checkRls.ts` and integration tests), `gitleaks`, `npm audit`, CodeQL, `zizmor`, version-drift check |
| `migrate.yml` | push to `dev` → `staging`; push to `main` → `production` (reviewer approval) | Runs `drizzle-kit migrate` with the `app_migrator` connection string from the Environment secret, then triggers the Render deploy hook **only if** migrations succeed. Never on PRs. A failed migration blocks deployment |
| `maintenance.yml` | daily schedule + manual | runs `cleanup.ts` in the `maintenance` Environment (no reviewer; limited to `main`) |
| `rotation-reminder.yml` | monthly schedule + manual | opens an issue listing secrets due for rotation (see Secrets); no secrets needed |

- **Version-drift check** (in `ci.yml`): fail if `.nvmrc`, `NODE_VERSION` in `render.yaml`, and the Node line in [`structure.md`](./structure.md) → Stack disagree.
- **Order of a release:** merge → CI passes → `migrate` runs (production waits for human reviewer approval) → Render deploy hook runs **only after** `migrate` succeeds. Because migrations are backward-compatible, the old app keeps working until the new one is live.
- **Post-deploy smoke test:** call `https://<host>/api/health` (staging adds the Access service-token headers), expect `200 {"ok":true}` and an HSTS header.
- **Maintenance job:** performs database and provider-user cleanup only—purges expired sessions, rate limits, invites, and 21-day nickname reservations, purges unverified or never-onboarded provider users, and retries failed provider deletions (see [`database.md`](./database.md)). Never send Render keep-alive pings. Even if cleanup queries incidentally count as Supabase activity, do **not** describe or rely on this job as a guaranteed Supabase availability mechanism (preserve the manual resume runbook below). GitHub may disable scheduled workflows in a public repo after about 60 days without activity: re-enable from the Actions tab, and keep the manual trigger.
- **Dependabot** (`dependabot.yml`): `npm` (root, `frontend/`, `backend/`) and `github-actions`, `target-branch: dev`, a `cooldown` of a few days. No Docker ecosystem.

## Secrets

Secrets are separated strictly between **application runtime secrets** (stored as Render secret files for the running Express service, never exposed in the frontend, repo, build output, logs, or unrelated services) and **GitHub Actions workflow secrets** (separate, narrowly scoped secrets in protected GitHub Environments specifically for migrations, maintenance cleanup, staging smoke tests, and gated deploy triggers). GitHub Actions never receives or reuses the full application runtime secret set, and staging and production credentials are always separate.

Every secret has a rotation interval so rotation is routine, not an emergency skill. Intervals are tracked in `.github/rotation.json` (names and dates only, never values) and checked by the reminder workflow (see [Rotation reminders](#rotation-reminders)).

| Secret | Where | Read by | Rotate every | Why that interval |
|---|---|---|---|---|
| App database URL (`app_runtime` password) | Render secret file (per service) | Running service | 90 days | Reaches all app data |
| Supabase secret key | Render secret file; also `maintenance` Environment (provider cleanup only) | Auth adapter only | 90 days | Admin access to every auth user |
| Resend API key (sending-only) | Render secret file | `emailService` | 90 days | Can send mail as our domain |
| Migration DB URL (`app_migrator` password) | GitHub Environment secret | `migrate` job | 90 days | Has DDL rights |
| Cleanup DB URL (`app_cleanup` password) | `maintenance` Environment secret | Maintenance job | 90 days | Delete rights on several tables |
| Origin-lock secret | Render secret file + Cloudflare Transform Rule | `originLock.ts` | 180 days | Only protects against bypassing Cloudflare; changing it touches two systems |
| Access service token (staging) | `staging` Environment secret | Smoke test | 365 days | Only opens staging health check; set the token's own expiry to match |
| Rate-limit HMAC key | Render secret file (per service) | `rateLimit.ts` | 365 days | Protects only the privacy of counter keys; rotating resets all counters, which is harmless |
| Render deploy hook | GitHub Environment secret | Release/migrate workflow | 365 days | Triggers deploy only after migration succeeds |

Any secret is also rotated immediately on suspected exposure, when someone with access leaves, and when access changes (see the leak runbook). Non-secret configuration (`NODE_VERSION`, `APP_ORIGIN`, `SUPABASE_URL`, publishable key, `*_FILE` paths) is in `render.yaml`. `.env.example` lists variable names with fake placeholders; real values never enter the repo.

### Rotation procedures
Rotation is manual: automating it would mean giving CI a credential powerful enough to change the secrets, which is a bigger risk than doing it by hand a few times a year. For each secret: generate the new value in a password manager, apply it in the order below, verify, then revoke the old one. Rotate staging first, then production. Do each one at a time and record the date in `.github/rotation.json`.

- **Database role passwords** (`app_runtime`, `app_migrator`, `app_cleanup`): in the Supabase SQL editor run `ALTER ROLE <role> PASSWORD '<new>'`, then immediately update the matching secret (Render secret file and "Save and deploy", or the GitHub Environment secret). The runtime role has a brief window of failed requests between the two steps, which is acceptable for a demo. Verify with `/api/health` plus one database-backed request (for `app_migrator` and `app_cleanup`, run the `migrate` or maintenance workflow manually).
- **Supabase secret key:** create a new secret key in the Supabase dashboard, update the Render secret file and the `maintenance` Environment secret, deploy, run the maintenance workflow manually to prove the admin calls work, then delete the old key. (Verify on staging that the dashboard allows two keys at once; if not, expect a short window of failed admin calls.)
- **Resend API key:** create a new sending-only API key in Resend.com, update the Render secret file and deploy, send a test notification on staging, then revoke the old key.
- **Origin-lock secret (two places, no downtime):** `originLock.ts` accepts the current secret and an optional second one (`origin-lock-secret-next`). (1) Add the new value as `origin-lock-secret-next` and deploy; (2) change the Cloudflare Transform Rule to send the new value; (3) confirm `/api/health` still works through Cloudflare; (4) move the new value into `origin-lock-secret`, delete `origin-lock-secret-next`, and deploy.
- **Access service token:** create a new service token in Cloudflare Zero Trust, add it to the service-auth policy, update the `staging` Environment secrets, run the smoke test, then delete the old token.
- **Rate-limit HMAC key:** replace the Render secret file and deploy. Existing counters stop matching, so limits reset, which is harmless.
- **Deploy hook:** regenerate in Render and update the GitHub Environment secret.

### Rotation reminders
`.github/workflows/rotation-reminder.yml` runs on a monthly schedule (and manually). It reads `.github/rotation.json`, which lists each secret's name, interval in days, and the date it was last rotated, and **opens a GitHub issue assigned to the owner** listing every secret that is due within the next 14 days. GitHub emails assigned users, so this reminds you by email without storing any email credential or secret anywhere. It needs only `issues: write` and no repository secrets. Keep GitHub email notifications on, and keep a recurring calendar event as a backup, because GitHub can disable scheduled workflows in a public repo after about 60 days without activity. After rotating, update `last_rotated` in `rotation.json` and close the issue.

## Runbooks

**Leaked secret:** (1) revoke or regenerate it at the source (Supabase, Resend.com, Cloudflare, Render, GitHub); (2) replace the secret everywhere in the inventory above and redeploy, using the rotation procedure for that secret; (3) remove it from any place it was exposed (git history rewrite is not enough; assume it was copied); (4) review logs and provider dashboards for use between exposure and revocation; (5) record what happened and the fix.

**Bad deploy:** roll back in the Render dashboard (the last two deploys). If a migration was involved, ship a corrective forward migration; do not hand-edit the production database. Take a `pg_dump` first when in doubt.

**Supabase project paused:** resume it in the dashboard, then re-run the maintenance workflow.

**Staging smoke test fails with 403/redirect:** the Access service token or policy is wrong; check the `staging` Environment secrets.

**First-time setup order:** Cloudflare account and domain → Supabase projects (database + roles per [`database.md`](./database.md), Auth settings per [`auth.md`](./auth.md)) → Resend.com account and sending domain (SPF/DKIM/DMARC) → Render services from `render.yaml` and secret files → Cloudflare DNS, origin-lock rule, Access → GitHub Environments and secrets → first deploy to staging → checklist below → production.

## Staging verification checklist

Facts not confirmed from documentation. Check each on staging before production and update the docs with the result.

- [ ] Header chain through Cloudflare and Render: which header carries the client IP, and the correct `trust proxy` hop count.
- [ ] Origin lock: Cloudflare overwrites client-supplied, forged, and duplicate `X-Origin-Auth` headers; direct origin requests with missing, forged, or duplicate headers are rejected; the `onrender.com` URL is disabled.
- [ ] Staging Cloudflare Access service token reaches `staging.<domain>/api/health` (`200 {"ok":true}`) and cannot access other staging pages or `/api/*` routes.
- [ ] Migration-before-deploy orchestration: `migrate` runs first (including production approval gate), the Render deploy hook runs only on migration success, and a failed migration blocks deployment.
- [ ] Blueprint-configured `domains`, `renderSubdomainPolicy: disabled`, `previews.generation: off`, and `autoDeployTrigger: off` apply cleanly in Render; custom domain DNS/TLS is verified and `onrender.com` returns disabled.
- [ ] What `NODE_VERSION=24` resolves to (must satisfy the floor in `structure.md` → Stack).
- [ ] Secret files are **not** readable during the build step, and GitHub Actions workflow secrets remain strictly separate from Render runtime secrets.
- [ ] Render free plan supports secret files as described.
- [ ] Supabase: when unverified users are created (request vs verify), the admin sign-out call works, OTP expiry limits, and which email template new users receive ([`auth.md`](./auth.md)).
- [ ] Supabase: the `app_runtime` role has no `BYPASSRLS` and works with explicit RLS policies.
- [ ] Cloudflare caches `/assets/*`, does not cache `index.html` or `/api/*`.
- [ ] Scheduled cleanup workflow runs on schedule for cleanup only (no Render keep-alive pings); behavior after 60 days of inactivity.
- [ ] `pg_cron` availability on the free plan (optional alternative to the workflow).
- [ ] Cold start: first request after idle shows the loading state and completes.
- [ ] Supabase allows two secret keys at once (zero-downtime key rotation); otherwise note the short outage window.
- [ ] The rotation reminder workflow opens an issue and GitHub emails the assignee.
- [ ] Account deletion leaves no trace of the email in the `auth` schema, including its audit log.
