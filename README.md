# Education Planner

A simple, security-minded classroom app in the spirit of Google Classroom. Teachers create classes, assignments, grades, and announcements; students join with a code or invite link and see their own work; teachers can send one-way notification messages to students.

> **This is an MVP / demo for a small group of invited testers.** It is not meant for real classrooms or real student data, and no legal or privacy compliance work (COPPA, FERPA, GDPR, school agreements) has been done. Please do not use it with real students or schools.

"Education Planner" is a working name.

> To run, intialize first with `npm prepare` and `npm install:all` to install pre-commit hooks

## Design goals

1. **Simple.** Only the features in the spec are built.
2. **Secure, with minimal data.** The app knows a person's email address and a chosen nickname, nothing else about their identity. What is stored is protected accordingly.

## What it does

- **Two account types:** teacher and student, signed in with an emailed code (no passwords).
- **Classes and invites:** teachers create classes and share a 10-digit join code or invite link that expires within 14 days.
- **Announcements, assignments, and grades:** drafts and publishing, due dates, pass/fail or points grading, feedback.
- **Messages:** teacher-to-student threads; the student gets an email notification only, never the message text.
- **Nicknames:** unique, changeable display names; deleting an account anonymizes the person.

The full behavior is in [`education_planner.md`](./docs/education_planner.md).

## Status

Pre-development: the design docs are written and the code does not exist yet. Progress is tracked in the milestone table in [`roadmap.md`](./docs/roadmap.md).

## Documentation

| Doc | What it covers |
|---|---|
| [`education_planner.md`](./docs/education_planner.md) | Product behavior and business rules |
| [`structure.md`](./docs/structure.md) | Technology stack and versions, repo layout, API routes |
| [`auth.md`](./docs/auth.md) | Sign-in, sessions, account deletion, auth provider settings |
| [`database.md`](./docs/database.md) | Schema, row-level security, migrations, data lifecycle |
| [`security_plan.md`](./docs/security_plan.md) | Security rules and required tests (backend, frontend, deployment) |
| [`deployment.md`](./docs/deployment.md) | Hosting, CI/CD, secrets, rotation, runbooks |
| [`STYLE.md`](./STYLE.md) | Code style, UI conventions, and copy rules |
| [`roadmap.md`](./docs/roadmap.md) | Milestones and their status |
| [`AGENTS.md`](./AGENTS.md) | Entry point for AI coding agents |
| [`agent_workflow.md`](./docs/agent_workflow.md) | How agents are used on this project |

Each fact lives in exactly one doc and the others link to it. The technology stack is listed only in [`structure.md`](./docs/structure.md) → Stack.

## Getting started

There is nothing to run yet. Once Milestone 0 and 1 are complete, this section will cover local setup, environment variables (see `.env.example`), and the scripts for building, testing, linting, and formatting.

## Contributing

Contributions are welcome once the project is under way. Before opening an issue or pull request, read [`AGENTS.md`](./AGENTS.md) and [`STYLE.md`](./STYLE.md). Pull requests go to the `dev` branch and must pass the required CI checks. Features outside [`education_planner.md`](./docs/education_planner.md) are out of scope for the MVP.

## Reporting security issues

Please report vulnerabilities privately rather than in a public issue, using GitHub's private vulnerability reporting on this repository once it is enabled. Do not include real personal data in any report.

## License

The **code** in this repository is released under the [MIT License](./LICENSE). Deployed instances and any data they hold are not covered by that license.
