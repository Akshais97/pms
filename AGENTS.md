# Development instructions for the client portal

Build the client portal first. The first convincing demo is a client and an agency manager working in separate sessions on the same persisted brief and creative. A menu full of sample pages does not meet that goal.

## Read before coding

1. Read [MINI_PRD.md](MINI_PRD.md) for the user journey, scope and priority, [TRD.md](TRD.md) for contracts and tests, then [TECH_STACK.md](TECH_STACK.md) for verified ERP paths, tooling and motion references.
2. Inspect the current repository, its local instructions, package scripts, lockfiles, schema, migrations, role guards, mail provider and existing tests. The evidence snapshot is `Akshais97/cherp@3cc0d08`. Identify drift before editing. If working in a different checkout, map the equivalent services and document any unavailable integration. Never create a replacement ERP just because the expected directory is missing.
3. Read the supplied reference files below as product evidence. They contain sample dates, people, budgets and simulated actions. Never promote those into production configuration. Keep demos outside public assets. If this kit is supplied outside the repository, apply these instructions to the assigned development task and preserve existing repository instructions.

| Reference in `references/` | Use it for |
| --- | --- |
| `Features.md` | Explicit scope, AI constraints, motion links and chat workstreams. Two image references are unresolved. Do not invent their contents. |
| `PMS_Navbar(1).html` | Top-level order, submenu grouping, focus and pointer behaviour. Use the linked navbar clip for visual direction. |
| `index.html`, `style.css`, `app.js` | Concord campaign fields, dual-date timeline, detail drawers, scope and workflow examples. Open the three together. |
| `chlear_command_demo.html` | Multiple projects, action queue, review history, what-if scheduling, brand hub, meetings and shared scorecard. `chlear_command_demo(1).html` is byte-identical. |

Resolve differences using the current user brief first. Preserve explicit requirements in Features. Apply the PRD and TRD decisions for ambiguous prototype behaviour. If a live contract differs from the sample, preserve that contract and flag the difference. Continue independent work while a real external dependency is unavailable.

## Build order

Work in small end-to-end changes. Each change includes storage, authorisation, API, UI and tests as applicable. Keep a short checklist against C01–C10 and T01–T09. Proceed between steps without waiting for a routine sign-off.

1. **Prove access.** Add the Next.js portal alongside the existing Vite UI. Wire ERP authentication, client selection and explicitly shared workflows. Seed isolated test accounts. Prove that the second client cannot read the first client’s work. Audit the legacy dashboard before enabling clients.
2. **Complete the first loop.** Add a monthly brief, private upload and submission receipt. In the existing agency UI add the smallest controls needed for intake and acceptance. Publish a reviewed V1, pin feedback, request changes, publish V2 and approve V2. Verify persisted history and one revision from two browsers. Implement the real server actions now.
3. **Make the dates reliable.** Add field dependencies, wait intervals, scheduled detection, date computation, email outbox and shared timeline. Test the 24-hour blocker rule with a fake clock. Keep forecast, original, agreed and actual separate.
4. **Connect the remaining client views.** Build the action queue, project and task tabs, unread counts, chat, calendar, scope ledger, meetings, shared files and reporting from the same records. Include one-off requests and change authorisation. Complete approved client actions without requiring a role switch.
5. **Connect assistance and finish the experience.** Add live read-only OpenAI functions over the tested services, contextual app help, daily briefing and recovery states. Apply the motion map, keyboard use and reduced motion across the actual routes. The portal must continue working when AI is unavailable.
6. **Verify the pilot.** Execute the TRD test matrix. Fix failures, rerun relevant ERP regressions and report remaining provider or deployment dependencies. Leave advanced agency work in TRD section 11 for the subsequent scope unless expressly requested.

## Who approves what

- **Work the agency delivers is approved by the client.** Creative versions, quotes for extra scope and revised commitments are decided by client users (with the matching approval grant). Agency users never sign on the client's behalf.
- **Briefs and inputs the client gives are approved by the agency.** The agency PM (or a delegated agency reviewer) accepts a brief, accepts individual inputs or asks for clarification. A client cannot accept their own brief.
- On the client account `crash.club` every client user (Sakshi, Sr Brand Manager; Priya, Brand Manager; and Riya, Creative Director) can submit briefs and approve agency work. A review still names an assignee, but the account setting `anyApproverCanDecide` lets any client approver decide it.

## Shared components from `files/`

For dashboard layout and control changes, use the local [Taste Skill](.agents/skills/design-taste-frontend/SKILL.md) and its [workspace guide](.agents/skills/design-taste-frontend/subskills/workspace/SKILL.md). Preserve the portal theme, approved navigation and existing permissions. Check long labels, empty and populated data, keyboard use and phone widths. The local copy comes from [Leonxlnx/taste-skill at bada7b7](https://github.com/Leonxlnx/taste-skill/tree/bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb/skills/taste-skill) under the included MIT license.

`Marketerp/files/` is where the owner builds the reusable UI components. Never edit anything inside `files/`. Copy a finished component into `portal/` (keep a note of its source path at the top of the copy) and use the copy. When a component there is updated, re-copy it rather than patching the portal version by hand.

Finished and ready to copy: animated top navigation, interactive 3D landing page, landing page cards and scroll animations, AI assistant opening and conversation animations, and dashboard view transitions. From the dashboard take **only the view-transition effect**, not its dashboard layout or data.

## Email

Portal email goes out over SMTP (Gmail by default) with nodemailer, not Resend. Configure `SMTP_USER` and `SMTP_PASS` (a Google App Password) in `.env`. Approval requests, change quotes, blockers and brief requests queue email through the transactional outbox; without SMTP settings the mail is written to the local sink instead.

## Implementation rules

- `portal/` owns Next.js presentation. `backend/src/portal/` owns new Nest controllers, policy checks and orchestration. Reuse the existing Prisma service, task/workflow functions, mail, notifications, activity logs and schedulers. Extend `frontend/` only for agency actions required now. Avoid an ERP rewrite, duplicated auth or another backend.
- Use a single route registry for navigation, role-aware help and links. Keep **Approvals second** and Inbox visible. The assistant has a corner launcher and a menu shortcut opening one overlay. Support direct URLs, history, focus return and keyboard alternatives to dragging.
- Keep production data on the server. Never copy the preview role toggle, localStorage business state, fake toasts, hardcoded metrics, placeholder AI answers or demo success conditions. Never prefill an absent KPI with zero.
- Enforce tenant, client, project, sharing, assignment and capability on the server. Keep existing private comments and historical tasks private. Recheck access on downloads, mentions, exports and AI queries. Do not log secrets, tokens, raw prompts or signed URLs.
- Snapshot briefs, files, decisions and original dates. Count formal change requests once. Authorise quotes and creative decisions separately. For state changes require a stable request ID and a revision check on updates. Queue notifications transactionally.
- Preserve valid input on error. Explain what failed and offer one useful recovery action. Avoid raw server text, JSON and stack traces in every client surface. Never let a model invent a date, calculate an authoritative metric or update a record.
- Keep production credentials, live mail, deployments and destructive migrations outside local tests. Use additive changes, synthetic fixtures and a mail sink. Do not overwrite unrelated work. If adding this document to a repository that already has an AGENTS.md, merge the applicable guidance safely.

## Commands and evidence

Run from the repository root after checking the actual scripts. Use the package manager matching each lockfile. For the reviewed ERP, the following scripts exist. Run data-dependent tests only against an isolated test database and inspect each script for external effects.

```sh
npm --prefix backend run build
npm --prefix backend run test:auth
npm --prefix backend run test:sprint7
npm --prefix frontend run build
```

Add the following scripts with the new implementation. They are proposed and must be wired before claiming success.

```sh
npm --prefix backend run test:portal
npm --prefix portal run lint
npm --prefix portal run typecheck
npm --prefix portal run test
npm --prefix portal run build
npm --prefix portal run test:e2e
```

At handoff, list the changed files and migrations, run instructions, new configuration names without values, the status of each C-ID and T-ID, tests actually run and any untested integrations. Include evidence of mobile and desktop review, isolation, a version conflict, a retried notification and an AI failure. Clearly distinguish locally tested behaviour from live provider delivery.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
