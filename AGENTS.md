# AGENTS.md

Guidance for coding agents working in this repository. Keep this file short; the details live in the docs listed below.

## What this is

**Education Planner** is a simple Google Classroom-style app: teachers create classes, assignments, grades, and announcements; students join with a code or invite link and see their own work; teachers can send one-way messages to students.

It is an **MVP/demo for a handful of invited testers** using pseudonymous test data, not a production-grade service or a deployment for real classrooms. **No real student or school data may be used** until legal, privacy, and operational reviews are complete. Two priorities, in order of how often they decide a question:

1. **Simple.** Build only what the spec describes.
2. **Secure and minimal data.** Identity data is only an email, a nickname, and a saved timezone, and everything stored is protected accordingly.

**Technology: see [`structure.md`](./docs/structure.md) → Stack.** Do not restate stack choices or versions anywhere else.

## Docs map

Read the doc that owns the topic before changing code in that area.

| Doc | Source of truth for | Read it when |
|---|---|---|
| [`education_planner.md`](./docs/education_planner.md) | Day-to-day product behavior: roles, classes, invites, assignments, grades, messages, nicknames, text rules, out-of-scope list | Building or changing any feature |
| [`structure.md`](./docs/structure.md) | **Stack** and version pins, repo layout, **API surface** with access policies | Choosing a tool, creating or moving files, adding a route |
| [`auth.md`](./docs/auth.md) | Email-code sign-in, pending sessions, sessions, account deletion, the auth adapter, Supabase Auth settings | Touching sign-in, sessions, or anything that uses the provider |
| [`database.md`](./docs/database.md) | Schema, RLS and DB roles, Supabase setup, migrations, data lifecycle | Touching tables, queries, migrations, or cleanup |
| [`security_plan.md`](./docs/security_plan.md) | Cross-cutting security rules and required tests (Backend, Frontend SPA, Deployment), deferred items | Touching CSRF, validation, email, logging, headers, CI, or secrets |
| [`deployment.md`](./docs/deployment.md) | Render, Cloudflare, GitHub Actions, secrets inventory, runbooks, staging checklist | Touching `render.yaml`, workflows, or configuration |
| [`roadmap.md`](./docs/roadmap.md) | Ordered milestones with exit criteria and an "Is done?" status column (human-set) | Deciding what to build next; check the status before starting work |
| [`agent_workflow.md`](./docs/agent_workflow.md) | How agents are used: task workflow, **branch flow** (PRs go to `dev`; `main` only from `dev` or a human hotfix), reviewer checklist, guardrails, human-only tasks | Starting a task, opening or reviewing a PR, or unsure what an agent may do |
| [`STYLE.md`](./STYLE.md) | **All** styling: formatting, TypeScript/ESLint rules, naming, code layout, UI conventions and copy, tests, docs style | Before writing or reviewing any code or UI |

## How to read the docs

- **Each fact lives in one doc; the others link to it.** The planner says *what* to build, `structure.md` says *with what and where*, `auth.md` and `database.md` say how identity and data work, `security_plan.md` says *how to build it safely*, `deployment.md` says *how it runs*, and `STYLE.md` says *how code and UI should look*. A security rule outweighs convenience.
- **Conflicts:** if two docs disagree, or a doc disagrees with the code, do not guess. Flag it and ask.
- **Status wording matters:**
  - *Out of Scope (MVP)* means do not build it.
  - *Deferred* (end of `security_plan.md`) means deliberately not built yet.
  - *Accepted for MVP* or *known limitation* means leave it alone unless asked.
  - Checklist items in `deployment.md` → Staging verification are **unverified assumptions**; do not treat them as facts.
- **The docs describe a target.** Not every file or folder exists yet; check the repo before assuming. Sample configs in `deployment.md` are untested drafts, and `<angle brackets>` mark placeholders.

## Working rules

1. **Only build what the planner describes.** Do not add endpoints, tables, columns, or features that are not listed. If something seems necessary, propose it and ask first.
2. **Check `security_plan.md` first** for the area you are changing, and add the tests it lists for that area.
3. **Layering:** routes stay thin (parse → validate with Zod → authorize → call a service → respond). Business rules live in services. Ownership is enforced inside the SQL query, and an unowned resource returns `404`, not `403`. Every route has an explicit access policy.
4. **Auth goes through the adapter.** Only `backend/src/auth/providers/supabaseAuthProvider.ts` may import `@supabase/supabase-js`; the frontend never does. No SQL against the `auth` schema. Emails are not stored in our tables.
5. **Never commit secrets.** `.env.example` holds names and fake placeholders only. Application runtime secrets live in Render secret files; separate, narrowly scoped workflow secrets live in GitHub Environments (never the full runtime secret set). Never log tokens, codes, join codes, session ids, emails, message bodies, cookies, or query strings.
6. **Tokens stay out of URLs and storage.** No `GET` endpoints under `/auth`; invite tokens travel in the URL fragment or POST bodies; nothing credential-like goes in `localStorage` or `sessionStorage`.
7. **Dependencies:** prefer none, because every package is supply-chain attack surface. Write small helpers in the repo instead, justify any new dependency, and keep the ones you have on current patched versions.
8. **Keep the docs in sync.** Update the doc that owns the fact you changed (see the docs map), in the same change as the code.

## Styling and conventions

[`STYLE.md`](./STYLE.md) is the single source of truth for formatting, TypeScript and ESLint rules, naming, code layout, UI conventions and copy, tests, and docs style. Read it before writing code, and do not restate style rules in other docs. Prettier and ESLint enforce most of it: run `format`, `lint`, and `typecheck` before finishing a change. If a style question is not answered there, follow the surrounding code and ask.
