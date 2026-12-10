# Structure

Three things live here: the **Stack** (the only place technology choices and version pins appear), the **Repo layout** (where code lives), and the **API surface** (every route and who may call it). Other docs link here instead of repeating them.

Contents: [Stack](#stack) · [Repo layout](#repo-layout) · [API surface](#api-surface)

---

## Stack

| Layer | Choice | Pin / rule | Details in |
|---|---|---|---|
| Runtime | Node.js **24 LTS** | ≥ 24.22.3; `NODE_VERSION` in `render.yaml` and `.nvmrc` hold only the major line `24`, so CI, local `nvm`, and Render resolve to the newest 24.x and pick up security releases without a version bump (CI checks both match this table). Never alpha or current lines. Render does not offer Node 26 | [`deployment.md`](./deployment.md) |
| Language | TypeScript, `strict` | No `any`, no `@ts-ignore` | [`STYLE.md`](./STYLE.md) |
| Frontend | Vite + React SPA | Built to static files, served by Express | [`STYLE.md`](./STYLE.md) |
| Routing | React Router, **Declarative mode only** | `BrowserRouter` / `<Routes>`; never `HashRouter`; `react-router` ≥ 7.18.0; no Framework or Data mode; `?next=` validated by us | [`security_plan.md`](./security_plan.md) |
| Styling | Tailwind CSS | Utility classes only | [`STYLE.md`](./STYLE.md) |
| Backend | Express 5 | One service serves `/api` and the built SPA | below, [`deployment.md`](./deployment.md) |
| Validation | Zod | `.strict()` on bodies | [`security_plan.md`](./security_plan.md) |
| Database | Supabase Postgres | Data API disabled, RLS on every table | [`database.md`](./database.md) |
| ORM | Drizzle + `drizzle-kit` over `node-postgres` | App role has no DDL | [`database.md`](./database.md) |
| Auth | Supabase Auth via `@supabase/supabase-js`, backend only, behind an adapter | Typed email codes; our own session cookie | [`auth.md`](./auth.md) |
| Notification email | **Resend.com HTTPS API** | Render's free tier blocks outbound SMTP, so notification sends use no SMTP client | [`security_plan.md`](./security_plan.md) |
| Logging | Pino | Redaction on | [`security_plan.md`](./security_plan.md) |
| Testing | Vitest, Supertest, React Testing Library | Replaces Jest | [`STYLE.md`](./STYLE.md) |
| Formatting / lint | Prettier, ESLint (flat config) | | [`STYLE.md`](./STYLE.md) |
| Hosting | Render, one free web service per environment | Public demo/test deployment (`dev` and `main`); `render.yaml` Blueprint (not production-grade hosting) | [`deployment.md`](./deployment.md) |
| Edge | Cloudflare (registrar, DNS, WAF, cache, Access on staging) | Free plan | [`deployment.md`](./deployment.md) |
| CI/CD | GitHub Actions | Actions pinned to SHAs | [`deployment.md`](./deployment.md) |
| License | MIT | Code only; deployed instances and data are not covered | `LICENSE` |

Everything else in the dependency tree is justified individually (minimal-dependency policy in [`security_plan.md`](./security_plan.md) → Supply chain). Exact package versions come from the committed lockfile; this table pins only the lines that need a floor.

---

## Repo layout

One repository, two packages, one deployed service per environment.

```
education_planner/
├── .gitignore                # Excludes .env*, build outputs, local artifacts
├── .nvmrc                    # Node major line `24` (must match the Stack table and render.yaml)
├── .env.example              # Variable names + fake placeholders only
├── render.yaml               # Render Blueprint: staging + production services
├── AGENTS.md  STYLE.md
├── docs/
│   ├── education_planner.md  structure.md  auth.md  database.md
│   └── security_plan.md  deployment.md  roadmap.md  agent_workflow.md
├── .github/
│   ├── workflows/            # ci.yml, migrate.yml, maintenance.yml, rotation-reminder.yml
│   ├── rotation.json         # Secret names, rotation intervals, last-rotated dates (no values)
│   ├── CODEOWNERS
│   └── dependabot.yml
├── frontend/                 # Vite + React SPA (TypeScript)
└── backend/                  # Express API + static host for the SPA (TypeScript)
```

### `frontend/`

```
frontend/
├── package.json  tsconfig.json  vite.config.ts  index.html
├── src/
│   ├── main.tsx                    # Mounts <App/> inside <BrowserRouter>
│   ├── App.tsx
│   ├── routes.tsx                  # The single route table (<Routes>), guards, 404
│   ├── globals.css                 # Tailwind entry + theme tokens (from Figma)
│   ├── pages/
│   │   ├── Home.tsx                # Role-aware redirect
│   │   ├── Login.tsx               # Email → code
│   │   ├── Onboarding.tsx          # Role + timezone + nickname (pending session only)
│   │   ├── Join.tsx                # Join via code or invite link
│   │   ├── NotFound.tsx
│   │   ├── teacher/                # Classes, ClassOverview, Assignments, AssignmentDetail,
│   │   │                           # Grades, Students, Messages, MessageThread, Settings
│   │   └── student/                # Classes, ClassOverview, Assignments, AssignmentDetail,
│   │                               # Grades, Messages, MessageThread, Settings
│   ├── components/
│   │   ├── ui/                     # Shared primitives (buttons, inputs, …)
│   │   └── auth/  classes/  assignments/  grades/  announcements/  messages/
│   ├── lib/
│   │   ├── api.ts                  # Typed fetch wrapper → fixed list of /api endpoints
│   │   ├── session.ts              # Session context (calls POST /auth/session)
│   │   ├── links.ts                # Allowlisted-link check (shared fixtures with backend)
│   │   └── dates.ts                # Unix timestamp (seconds) ↔ saved-timezone display helpers
│   ├── hooks/
│   └── types/api.ts                # Request/response types (Zod-derived)
└── __tests__/                      # Vitest + React Testing Library
```

Notes:
- Role-prefixed URL trees (`/teacher/*`, `/student/*`) keep role UIs and guards separate. Route guards in `routes.tsx` are a **convenience only**; every API route enforces auth itself.
- `/join` is top-level: enrollment is post-auth and pre-class-membership, and invite links need one stable entry URL. Its token comes from the URL fragment and stays in page memory.
- Messaging is **direct teacher ↔ student** (not class-scoped); a class roster may link into a thread but does not own it.
- The frontend calls only `/api` on its own origin. No database or third-party calls from the browser, and it never imports Supabase.

### `backend/`

```
backend/
├── package.json  tsconfig.json  drizzle.config.ts
├── db/roles.sql                        # Reference SQL for the three DB roles
├── scripts/checkRls.ts                 # CI: every table has RLS
├── src/
│   ├── index.ts                        # Server bootstrap, graceful shutdown
│   ├── app.ts                          # Express app: middleware, /api routers, SPA hosting
│   ├── config/env.ts                   # Zod-validated env + *_FILE secret reading
│   ├── db/
│   │   ├── client.ts                   # node-postgres + Drizzle
│   │   ├── schema/                     # One module per table in database.md
│   │   └── migrations/                 # drizzle-kit output
│   ├── auth/
│   │   ├── authProvider.ts             # Adapter interface (see auth.md)
│   │   └── providers/
│   │       ├── supabaseAuthProvider.ts # ONLY file importing @supabase/supabase-js
│   │       └── fakeAuthProvider.ts     # In-memory, tests only
│   ├── middleware/
│   │   ├── originLock.ts               # Checks the Cloudflare secret header
│   │   ├── requireAuth.ts  requireRole.ts  policy.ts   # access policies
│   │   ├── verifyOrigin.ts             # CSRF layers
│   │   └── rateLimit.ts  errorHandler.ts
│   ├── routes/                         # auth, classes, enrollments, announcements,
│   │                                   # assignments, grades, messages, health
│   ├── services/                       # authService, classService, inviteService,
│   │                                   # enrollmentService, announcementService,
│   │                                   # assignmentService, gradeService, messageService,
│   │                                   # nicknameService, emailService
│   ├── validators/                     # Zod schemas per route; text.ts = link blocking
│   ├── jobs/cleanup.ts                 # Daily maintenance (see database.md)
│   └── utils/                          # crypto.ts, links.ts, nicknames.ts
└── __tests__/
    ├── unit/
    └── integration/api/                # Supertest against app.ts
```

Notes:
- **Routes** stay thin: parse → validate (Zod) → authorize → call service → respond.
- **Services** own business rules (enrollment checks, IDOR-safe queries, anonymization).
- `emailService` calls the **Resend.com HTTPS API** and gets recipient addresses from the auth adapter (`getEmail`).
- **SPA hosting** (in `app.ts`, after the `/api` routers): `express.static` for the built frontend (`index: false`, dotfiles ignored; `/assets/*` immutable with a one-year `max-age`; `index.html` `no-cache`), then a fallback route `app.get('/{*splat}', …)` that serves `index.html` only for `GET`/`HEAD` requests that accept HTML. Missing files under `/assets` return a real `404`; unknown `/api/*` returns a JSON `404`.
- Schema modules map 1:1 to the tables in [`database.md`](./database.md).

---

## API surface

All routes are under `/api`. Every route is registered with exactly one **access policy**:

| Policy | Meaning |
|---|---|
| `public` | No session needed |
| `pending` | A pending session (verified email, not yet onboarded) |
| `authed` | Any active session |
| `teacher` / `student` | Active session with that role |

Ownership (class, assignment, thread) is checked inside each query, and a resource the caller does not own returns `404`. The authorization-matrix test derives its route list from these registrations ([`security_plan.md`](./security_plan.md)). There are **no `GET` routes under `/auth`**.

| Route | Policy | Purpose |
|---|---|---|
| `GET /health` | public | Liveness; returns only `{ok: true}` |
| `POST /auth/request-code` | public | Email → emails a code (uniform response) |
| `POST /auth/verify` | public | Email + code → signed in, or `onboarding_required` |
| `POST /auth/register` | pending | Role + timezone + optional nickname → account + signed in |
| `POST /auth/session` | public (returns state) | Current user, role, and timezone, or pending / none |
| `POST /auth/logout` | public (acts on the cookie) | Sign out; optional `{all: true}` |
| `PATCH /auth/me` | authed | Update nickname and/or saved timezone |
| `DELETE /auth/me` | authed | Delete (anonymize) the account |
| `GET /classes` | teacher, student | Own classes (role-aware) |
| `POST /classes` | teacher | Create a class |
| `GET /classes/:id` | teacher, student | Class detail (teacher response includes the active invite) |
| `PATCH /classes/:id` | teacher | Edit a class |
| `POST /classes/:id/invite` | teacher | Create or regenerate the invite |
| `DELETE /classes/:id/invite` | teacher | Revoke the invite |
| `POST /enrollments/join` | student | Join with a code or invite token in the body |
| `GET /classes/:id/students` | teacher | Roster |
| `DELETE /classes/:id/students/:studentId` | teacher | Remove a student |
| `GET /classes/:id/announcements` | teacher, student | List |
| `POST /classes/:id/announcements` | teacher | Create |
| `PATCH /announcements/:id` | teacher | Edit |
| `DELETE /announcements/:id` | teacher | Delete |
| `GET /classes/:id/assignments` | teacher, student | List (students: published only) |
| `POST /classes/:id/assignments` | teacher | Create |
| `PATCH /assignments/:id` | teacher | Edit (grading-settings lock applies) |
| `DELETE /assignments/:id` | teacher | Delete a **draft** only |
| `POST /assignments/:id/publish` | teacher | Publish |
| `POST /assignments/:id/unpublish` | teacher | Unpublish |
| `GET /assignments/:id/grades` | teacher | Grades for an assignment (includes historical grades for removed students) |
| `PUT /assignments/:id/grades/:studentId` | teacher | Enter or update a grade (student must be currently enrolled) |
| `GET /classes/:id/my-grades` | student | Own grades (published, currently enrolled) |
| `GET /messages` | teacher, student | Role-aware inbox |
| `GET /messages/with/:counterpartId` | teacher, student | Thread with one counterpart |
| `POST /messages/with/:studentId` | teacher | Send a message |
| `POST /messages/:id/resend` | teacher | Resend a failed or stale-pending notification |

Notes:
- Role-aware routes list both roles; each role gets its own handler and the authorization test covers both.
- Responses use explicit DTOs; a raw database row is never returned, and no response contains an email address.
- What each route does for users is in [`education_planner.md`](./education_planner.md); auth routes in detail are in [`auth.md`](./auth.md).
