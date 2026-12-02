# Education Planner

A simple education app (similar in spirit to Google Classroom) where teachers manage classes, assignments, grades, and announcements, and students see their own work. This document describes **day-to-day product behavior and business rules only**. Technology and versions are in [`structure.md`](./structure.md) → Stack; sign-in internals in [`auth.md`](./auth.md); schema in [`database.md`](./database.md); security rules in [`security_plan.md`](./security_plan.md).

> **Scope:** This is a public MVP / demo for a small group of invited testers using pseudonymous test data, not a production classroom deployment or production-grade hosting. Data minimization and security are design priorities, but legal compliance for real student data (COPPA, FERPA, GDPR, school agreements) is explicitly out of scope. **No real student or school data may be used** until legal, privacy, and operational reviews are complete.

What the app knows about a person: **an email address, a nickname, and a saved timezone**. Grades, feedback, enrollments, and messages are attached to that pseudonymous identity.

## Accounts
- An account is either a **Student** or a **Teacher**. Anyone may register as a teacher in the MVP/demo (no teacher verification or mandatory teacher invitation; acceptable only within this small invited-tester/demo scope and the ban on real student/school data). The role is chosen once, during onboarding. To change it, delete the account and register again.
- **Signing in** uses an emailed code; there are no passwords. Registration is part of the same flow: a person enters their email, types the code, and, if the email has no account yet, finishes onboarding (role + timezone + optional nickname). Details are in [`auth.md`](./auth.md). Users can update their saved timezone later from Settings.
- The same email cannot hold both roles at once.
- **One account per browser:** signing in or registering replaces any account that browser was already signed into.
- Sessions last up to 7 days, or 8 hours of inactivity, then the user signs in again with a new code. There is no user-facing session-management page in the MVP.
- **Deleting an account** (from Settings):
  - No step-up reauthentication is required in the MVP. Before deletion proceeds, the UI shows a clear confirmation popup explaining these deletion consequences (a UI safeguard, not an additional authentication factor).
  - The person is **anonymized**: their nickname becomes the system-generated placeholder `Deleted-User-{id}` (exempt from the 3–32 character user-nickname limit), their email is removed from the system, and they are signed out everywhere. They can register again later, possibly under another role, as a brand-new account.
  - Their grades, messages, and enrollments stay attributed to the anonymized identity, and teachers cannot send new messages to a deleted student.
  - If a **teacher** deletes their account, all of their classes are **removed entirely** (invites, enrollments, announcements, assignments, grades) and their message threads and messages are deleted. This is the only way a class is ever removed.
  - Known limitation (accepted for the MVP): other users' free-text content (such as message bodies and grade feedback) may continue to contain identifying information about a deleted user and is not scrubbed. This limitation must be disclosed in the privacy statement, retention documentation, and deletion confirmation popup.

## Teachers
- Teachers create classes, and in each class they make assignments and announcements, enter grades, remove students, and message students.
- **Invites:** a class has at most one invite, represented by one invite record with two redemption methods: a **10-digit join code** and an **invite link**. Every invite has a teacher-chosen expiry, required and at most **14 days** after creation. Revoking, regenerating, or letting the invite expire invalidates both the join code and the invite link and removes the invite. The active code is shown on the class page.
- Teachers have a nickname, like everyone else.

## Students
- Students join a class with the 10-digit code or the invite link while it is active. Redemption is concurrency-safe and never creates duplicate enrollments.
- Students see announcements, **published** assignments, due dates, and their own grades and feedback, only for classes they are **currently enrolled in**.
- Students have one **inbox** of messages from teachers, independent of any class.
- If a teacher removes a student from a class, the student loses access to the class and their grades are **kept but hidden** from the student; if the student later rejoins the same class with a valid invite, they regain access to their existing historical grades and class history (subject to normal published-assignment and current-enrollment visibility rules). Removal does not block rejoining. Students cannot leave a class by themselves.

## Nicknames
- User-chosen nicknames (and onboarding-generated defaults) are distinct from system-generated anonymized nicknames (`Deleted-User-{id}`):
  - During onboarding people may set a nickname for others to identify them. The form recommends **not** using a real name.
  - If skipped, the app generates one: three words plus four digits, like `Super-Hamster-Follower-3531`.
  - User nicknames are **globally unique**, ignoring case.
  - Allowed characters for user nicknames: ASCII letters, digits, single spaces, hyphens, underscores; 3–32 characters; leading and trailing spaces are trimmed.
  - Rejected for user nicknames: the reserved prefix `Deleted-User-` and reserved words (`admin`, `administrator`, `support`, `teacher`, `student`, `principal`, `moderator`, `staff`, `system`), compared ignoring case, spaces, hyphens, and underscores.
  - System-generated anonymized nicknames (`Deleted-User-{id}`) set during account deletion are exempt from the 3–32 character limit and reserved-prefix check.
- **Renaming** is allowed at any time (rate-limited). Everything references people by id, so a rename only changes how they are displayed, including in old messages and rosters.
- **Reuse delay:** when a user changes their nickname, the **previous** nickname remains reserved (checked case-insensitively) for **3 weeks (21 days)** before it becomes available to another user. During that 21-day window, only the original owner may reclaim it (and the new nickname belongs immediately to the renaming user, unblocked by the reservation).

## Classes
- A teacher creates a class with a name and description. Classes cannot be archived or deleted by hand in the MVP; classes disappear only when the teacher deletes their account (see Accounts).

## Announcements
- Scoped to one class and broadcast-only. Teachers post, edit, and delete them; enrolled students read them in the class stream.

## Assignments
- An assignment has a title, description, and a class. Teachers can save drafts, publish and unpublish, and edit after posting.
- Optional attributes:
  - **Grading style** (defaults to `Ungraded`): `Pass/Fail`, or points: `out of 100`, `out of 20`, or `out of {any positive number, including 1}` (teachers decide whether a one-point assignment is useful). Decimal scores such as `18.5 / 20` are allowed.
  - **Due date**, stored as a Unix timestamp (seconds) representing a specific instant (never a date-only value or shared class timezone). Teachers pick due dates in their saved timezone (design to come from Figma), and due dates are displayed in the timezone saved for each viewing user (selected during onboarding and editable in Settings). A teacher and student in different timezones may therefore see different local clock times and potentially different calendar dates for the same instant.
- **Grading settings lock:** grading style and maximum points cannot change once any grade exists for the assignment (the teacher is told it is locked).
- **Deletion:** only **drafts** can be deleted (unpublish first). Deleting an assignment also deletes its grades.
- Students never see drafts.

## Grades
- Grades are entered per **currently enrolled** student per assignment with a status of `graded`, `missing`, or `excused`, plus optional feedback (max 500 characters).
- Teachers can view historical grades for students who are no longer enrolled in their class, but cannot create or edit grades for a student while that student is not currently enrolled.
- Points assignments: a graded score must be between 0 and the maximum (no extra credit). Pass/fail assignments: graded means passed or not passed. Ungraded assignments accept only `missing` / `excused` and feedback. `missing` and `excused` carry no score.
- Students see only their own grades as soon as they are saved, and only for **published** assignments in classes they are **currently enrolled in**. There is no separate release step (accepted for the MVP).

## Messages
- **Direct teacher ↔ student messaging**, one thread per teacher–student pair, not tied to any class. Message bodies are plain text, max 2000 characters.
- A teacher may send a new message (or resend a failed or stale-pending notification) only to an active student who is **currently enrolled in at least one of that teacher's classes**. If enrollment ends, the existing thread stays visible to both teacher and student, but the teacher cannot send new messages or resend failed messages unless the student becomes enrolled in one of that teacher's classes again.
- Messaging is **one-way**: teachers send, students read (no student replies).
- **The message is stored in the app; the student's email gets only a notification** that a new message from `{nickname}` is waiting, with a link to their inbox. The message text is never emailed, the subject is fixed, the email comes from a `no-reply@` address through **Resend.com**, and neither person's email address is shown to the other.
- Notification status shown to the teacher (the only statuses in the MVP): `pending` (sending), `sent` (Resend.com accepted the request, which does not mean delivered or read), or `failed`. A failed notification keeps the message stored, and the teacher can **resend**. There is no automatic retry, and no delivery receipts, read receipts, or bounce tracking. A message still `pending` after more than 5 minutes counts as failed and can be resent. Resend is atomic/concurrency-safe so repeated clicks never create duplicate sends.
- Teachers use `/teacher/messages`, students use `/student/messages`. A class roster may link into the teacher's thread with that student.

## Text input rules
Apply to every free-text field: message bodies, announcement titles and bodies, assignment titles and descriptions, class names and descriptions, and grade feedback.
- **Links are blocked except for an allowlist.** Only `https://` links to these sites (and their subdomains) are allowed: `youtube.com`, `youtu.be`, `twitter.com`, `x.com`, `instagram.com`, `facebook.com`, `linkedin.com`, `reddit.com`. Anything else is rejected with a message: other sites, other schemes, `www.` prefixes, links with embedded credentials, and bare domains such as `example.com`. The check errs on the side of rejecting, so `Dr.Smith` typed without a space is also rejected.
- Hidden or tricky characters (control, zero-width, and right-to-left override characters) are rejected; newlines are fine in multi-line fields.
- Allowed links appear as clickable links; everything else displays as plain text.
- Known limits: this stops accidental and lazy links, not determined obfuscation, and allowlisted sites can still host anything.

## Out of scope (MVP)
Explicitly not included:

- **Student file uploads** (no submissions or attachments; teachers enter grades and status directly)
- **Student replies** to teachers, and any student-to-teacher or student-to-student messaging
- **Automatic retry** of failed notification emails (manual resend only)
- **Role switching** without deleting the account
- **Co-teachers** or multi-teacher classes
- **Archiving or deleting classes** (a class is removed only when its teacher deletes their account)
- **Students leaving a class** on their own
- **Read receipts**, delivery receipts, bounce tracking, and unread badges
- **Email change or account recovery** (delete and re-register)
- **Session-management UI** ("my active sessions" page)
- **Teacher verification** or mandatory teacher invitations
- **Step-up reauthentication** before account deletion
- **Automated PII scanning or redaction** of free-text content
- **Cross-class "upcoming due dates"** view and reminders
- **Compliance work** for real student data (see Scope)

## Keeping docs in sync
- Product behavior changes go here; then update the owning doc for anything they touch: [`structure.md`](./structure.md) (stack, layout, routes), [`auth.md`](./auth.md), [`database.md`](./database.md), [`security_plan.md`](./security_plan.md), [`deployment.md`](./deployment.md).
- All styling rules live in [`STYLE.md`](./STYLE.md).
