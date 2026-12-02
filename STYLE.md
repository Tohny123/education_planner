# STYLE.md

The single source of truth for **how code and UI should look**: tooling, formatting, TypeScript, naming, code layout, UI conventions, UI copy, tests, and docs. Other docs point here instead of restating style rules.

Where to look for other kinds of rules: what to build is in [`education_planner.md`](./docs/education_planner.md), technology and where files live are in [`structure.md`](./docs/structure.md), security rules are in [`security_plan.md`](./docs/security_plan.md), sign-in is in [`auth.md`](./docs/auth.md), the schema is in [`database.md`](./docs/database.md), and how the app runs is in [`deployment.md`](./docs/deployment.md).

---

## 1. Tooling and enforcement

- **Prettier** formats, **ESLint** lints, and **`tsc`** type-checks. All three run locally before every change and in CI as required checks (see `security_plan.md`, "CI/CD").
- **Dependency note:** `prettier-plugin-tailwindcss` is a dev dependency kept only for class sorting; under the minimal-dependency policy it may be dropped if not worth its supply-chain cost.
- Every `package.json` defines the scripts `format`, `format:check`, `lint`, `typecheck`, and `test`.
- Config files: `.prettierrc.json`, `.prettierignore`, and `.editorconfig` at the repo root; `eslint.config.mjs` (flat config) and `tsconfig.json` in each package.
- **ESLint rule sets:**
  - `typescript-eslint` recommended and strict, type-checked.
  - `eslint-plugin-security` and a safe-regex check (required by `security_plan.md` so validators stay ReDoS-safe).
  - Frontend only: React and React Hooks rules.
  - Backend only: `no-restricted-imports` forbids `@supabase/supabase-js` outside `backend/src/auth/providers/supabaseAuthProvider.ts` (see `auth.md`).
  - `eslint-config-prettier` last, so formatting rules never conflict with Prettier.
- Disabling a rule needs a reason on the same line: `// eslint-disable-next-line <rule> -- <why>`.

---

## 2. Formatting

Prettier owns formatting; do not hand-format. Settings (`prettier-plugin-tailwindcss` sorts Tailwind class names automatically; it only affects the frontend):

```json
{
  "printWidth": 100,
  "tabWidth": 2,
  "useTabs": false,
  "semi": true,
  "singleQuote": true,
  "trailingComma": "all",
  "arrowParens": "always",
  "endOfLine": "lf",
  "proseWrap": "preserve",
  "plugins": ["prettier-plugin-tailwindcss"]
}
```

`.editorconfig`: UTF-8, LF line endings, final newline, trimmed trailing whitespace, 2-space indent.

---

## 3. TypeScript

- **`strict: true` in every package**, using modern language features (ES modules, `async`/`await`, optional chaining, and so on) on the current Node.js LTS.
- No `any`: use `unknown` and narrow it with Zod. No `@ts-ignore`; use `@ts-expect-error` with a reason. No non-null assertions (`!`).
- **Types:** use `type` aliases by default; string-literal unions instead of `enum` (matching the database enums, e.g. `'teacher' | 'student'`); `import type` for type-only imports.
- **Zod is the source of truth for request and response shapes.** Derive types with `z.infer`; shared API types in `frontend/src/types/api.ts` mirror them.
- Explicit return types on exported functions; locals are inferred.
- Prefer plain exported functions over classes; named exports only, except where a tool requires a default export (config files, lazy-loaded pages).
- Use `const`, and never mutate function parameters.
- No `console.*` in application code: use the logger (scripts may use `console`). The logging rules in `security_plan.md` still apply.
- Do not swallow errors; let them reach `errorHandler.ts`.
- Comments explain *why*, not *what*. A `TODO` says what is missing and why.
- **Imports:** relative paths in the backend; the `@/` alias (mapped to `frontend/src`) in the frontend, configured in `tsconfig.json` and `vite.config.ts`.

---

## 4. Naming

| Thing | Convention | Example |
|---|---|---|
| Backend source files | camelCase `.ts` | `authService.ts`, `sessions.ts`, `rateLimit.ts` |
| Route files | one per resource, plural | `classes.ts`, `enrollments.ts` |
| Services | `<name>Service.ts` | `gradeService.ts` |
| Schema modules | one per table, camelCase | `classInvites.ts` for `class_invites` |
| Auth adapter | `authProvider.ts` interface; `<name>AuthProvider.ts` implementations | `supabaseAuthProvider.ts` |
| Zod schemas | `<name>Schema` | `createClassSchema` |
| React components | PascalCase file and export | `GradeTable.tsx` |
| Pages | PascalCase, one per route, under `src/pages/` (role folders `teacher/`, `student/`) | `pages/teacher/ClassOverview.tsx` |
| Route table | one file, `src/routes.tsx`; URL params camelCase | `/teacher/classes/:classId` |
| Hooks | `useXxx`, in `hooks/` | `useSession.ts` |
| Variables and functions | camelCase | `joinClass` |
| Types and components | PascalCase | `ClassInvite` |
| True constants | UPPER_SNAKE | `LINK_ALLOWLIST` |
| Database tables | plural snake_case | `message_threads` |
| Database columns | snake_case, mapped to camelCase properties in Drizzle | `created_at` → `createdAt` |
| Database enum values | lowercase snake_case | `pass_fail`, `missing` |
| API paths | lowercase plural nouns; kebab-case for multiple words; params as `:id`, `:studentId` | `/classes/:id/my-grades` |
| JSON fields | camelCase | `emailDeliveryStatus` |
| Environment variables | UPPER_SNAKE; file-based secrets end in `_FILE`; browser-visible ones start with `VITE_` and are never secret | `APP_DATABASE_URL_FILE` |
| Test files | `<module>.test.ts(x)` under `__tests__/` | `csrf.test.ts` |
| Docs | lowercase snake_case `.md`; root convention files keep their usual names | `security_plan.md`, `AGENTS.md`, `STYLE.md` |

`structure.md` holds the concrete file tree; this table holds the patterns.

---

## 5. Code layout conventions

- **Routes stay thin:** parse → validate (Zod) → authorize → call a service → respond. Business rules live in services; neither routes nor components contain business logic.
- One validators file per route area (`validators/`); schema modules map 1:1 to tables.
- **Frontend:**
  - Talk to the API only through `lib/api.ts`.
  - Group components by feature under `components/<feature>/`, with shared primitives in `components/ui/`. Style with Tailwind utilities (see UI conventions).
  - Keep teacher and student UIs in their own route trees (`teacher/`, `student/`).
  - Define every route in `src/routes.tsx` with React Router **Declarative mode** (`<Routes>`); no loaders, actions, or Data/Framework mode (see `structure.md`, Stack).
  - Pages compose components and call the API through `lib/api.ts`; they hold no business rules.
  - Lazy-load role trees (`React.lazy`) only if bundle size demands it.

---

## 6. UI conventions

- **Visual design comes from Figma later.** Until then, build semantic structure and behavior on the `components/ui` primitives with only the Tailwind utilities needed for layout, and do not invent visual design (colors, type, spacing). When the designs arrive, record the tokens in the Tailwind theme.
- **Styling system: Tailwind CSS.** All styling is Tailwind utility classes in JSX.
  - No CSS Modules, CSS-in-JS, or inline `style` attributes (the last keeps the CSP strict).
  - Design tokens (colors, type scale, spacing, radii, breakpoints) live in the Tailwind theme in the CSS entry file `src/globals.css` and are filled in from Figma. Use the tokens: no raw hex colors and no arbitrary values such as `w-[137px]`.
  - Repeated patterns become components in `components/ui/`, not copy-pasted class strings. Primitives take explicit variant props (for example `variant` and `size`) that map to complete class strings, and they do not accept a free-form `className` override, so conflicting utilities cannot occur.
  - Conditional classes use plain template literals or a short array join (`[...].filter(Boolean).join(' ')`). There is no class-merging library, to keep dependencies minimal.
  - Write complete class names. Never build them by concatenation (`bg-${color}-500`), or Tailwind cannot detect them.
  - Mobile-first: unprefixed utilities are the mobile layout, and `sm:`, `md:`, `lg:` add larger-screen changes.
- **Accessibility baseline**: semantic HTML, every input labelled, full keyboard operability, visible focus, sufficient contrast, no information conveyed by color alone, and live regions for asynchronous status messages. Target WCAG 2.2 AA.
- **Responsive:** mobile-first, because students are likely on phones (see the Tailwind rules above).
- **Dates and times:** due dates are stored as Unix timestamps (seconds) representing a specific instant and displayed in the viewing user's saved timezone (selected during onboarding and editable in Settings) through the helpers in `lib/dates.ts`; never format dates ad hoc or assume a shared class timezone or date-only value. Teachers choose due dates (date and time) in their saved timezone (design to come from Figma).
- **User-supplied text** (nicknames, messages, announcements, assignment text, feedback) renders as plain text. Links become clickable only through the allowlist helper in `lib/links.ts`, and `dangerouslySetInnerHTML` is never used. The rationale is in `security_plan.md`, Frontend, "Rendering & XSS".
- **Nicknames** are plain text and may change at any time (subject to the 21-day reuse reservation on the old nickname). System-generated `Deleted-User-…` placeholders are shown exactly as stored and are exempt from user-nickname length limits.
- **Forms:** validation messages appear next to their fields. Client-side validation mirrors the server's Zod rules and never replaces them.
- **Role separation:** hiding controls is a usability choice, not authorization. Never rely on it (see `security_plan.md`).

---

## 7. UI copy

- The onboarding nickname field explicitly recommends **not** using a real name.
- The login screen asks for an email, then a code. The "code sent" message is the same whether or not the email has an account ("If this email can sign in, a code is on its way").
- Wrong, expired, or reused sign-in codes get one generic error; invalid, expired, or non-existent join codes get one generic error. Neither reveals which case occurred. "Name taken" appears only in onboarding and rename.
- The first request after the free server has been idle can take about a minute: show a friendly loading state ("Waking things up…") rather than an error.
- A rate-limited response (`429`) shows a neutral "try again later" message.
- **Message status wording:** `pending` reads as sending; `sent` means the notification email was accepted by **Resend.com**, so never say "delivered" or "read"; `failed` shows the failure with a Resend action. Teachers never see a student's email address.
- The notification email is plain text with a fixed subject and states that replies are not read.
- Messages never expose internal details (IDs, stack traces, constraint names).
- Tone: short, plain, no jargon.

---

## 8. States every screen must handle

Design and build each of these deliberately, not as afterthoughts:

- Loading, empty, and generic error.
- Signed out or session expired (redirect to login); signed in with the wrong role.
- Wrong or expired sign-in code; expired onboarding (pending session timed out); invalid or expired join code or invite link.
- Cold start (the server is waking up).
- A student removed from a class (class and grades are no longer visible).
- A failed message notification (teacher sees the status and can resend).
- Rate limited.
- A deleted account (`Deleted-User-…`) appearing in rosters, grades, or threads, and the account deletion confirmation popup communicating deletion consequences.
- An assignment unpublished after students could see it; draft assignments visible only to the teacher.

---

## 9. Tests

- Vitest everywhere, with Supertest for backend API tests and React Testing Library for the frontend. Files are `*.test.ts(x)` under `__tests__/`, mirroring the layout in `structure.md`. Backend tests use the fake auth provider, never the real Supabase.
- Names read as sentences: `describe('<unit>')` with `it('<does X when Y>')`. Test behavior, not implementation.
- Shared fixtures live in `__tests__/fixtures/` (for example, the link-check fixtures used by both packages).
- The tests required by `security_plan.md` must exist for the code they cover.

---

## 10. Documentation

- Markdown formatted by Prettier (`proseWrap: preserve`), ATX headings, fenced code blocks with a language, relative links, and tables for maps and inventories.
- Docs are sources of truth: update them in the same change as the code (see the working rules in `AGENTS.md`).
- Keep `AGENTS.md` short. Style rules live only in this file.
