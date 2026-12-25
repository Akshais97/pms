# Plan for PMS_Feature_Requirements.md

Written before the code. Each feature says what it is for, what was decided, and where it lives. Client pages keep
their design: features are added to them, nothing is restyled.

## Rules every feature follows

- **The model proposes, the server decides, a person confirms.** Speech or text becomes a list of proposed steps. The
  server finds the records, people and dates itself, checks access again, and shows one card. Nothing changes before
  someone presses the button on that card. The model never supplies a date, a number or a record ID that is trusted.
- **Nobody signs for someone else.** An agency person saying "the client approved it" can't record an approval. The
  card says so and offers to remind the client. Approvals, quotes and brief acceptance stay on their own pages.
- **A date the client can see moves only when the client agrees**, so moving it sends them a proposal.
- **Not enough history is said in words.** Every forecast shows how many past items it rests on.
- Works without AI: every action also has a normal button. Works without dragging: every drag has a form.

## The features

| # | For | Decision | Where |
|---|---|---|---|
| F1 | Turning a comment into work without leaving it | Hovering, focusing or long-pressing a message shows one small bar: Reply, Assign, More (Forward, Copy text, Copy link). The writing box takes files up to 30 MB, voice notes and links. Files also appear in Files under "From comments" | Every conversation: chats, project chat, pins, on both sides |
| F2 | Planning from the calendar | "Add" on a day: a meeting or a date to remember, with people to ask. Each invited person accepts, declines or suggests another time. The organiser takes a suggestion with one press, and can put the old time back | Overall Calendar and Meetings, both sides |
| F3 | Speaking instead of typing | A microphone in the assistant. The recording is turned into text, used once and never stored | Assistant, both sides |
| F4 | An assistant that knows the portal | `lib/guide/PORTAL_GUIDE.md`: every screen, who can do what, and each journey step by step. The assistant opens the part it needs with a tool. A test fails when a page is missing from the guide | Assistant |
| F5 | Honest dates | "Realistic finish" beside the official date, from how long this kind of work and this client really take. "Show the history" opens the sum with every past item, and each one can be left out to see what changes | Agency: Gantt plan, Dates, task panel |
| F6 | No surprise overruns | One email to the client's project managers when a month's scope reaches 80%. Later crossings in that month show in the app only | Jobs, Commercial |
| F7 | No missed deadlines | Email to everyone on the agency side of that client, 6 hours and 2 hours before. Items due together share one email. Finished work is dropped before sending | Jobs |
| F8 | Who does what, when | Day view: 9 to 1 and 2 to 6. Work is placed in a slot, dragged to another time or person, or swapped with another client's work. The people on both sides of the swap are told | Agency: Team, Day |
| F9 | 15 seconds of talking becomes the update | Speech goes to the same engine as F11 and comes back as one Review & Execute card | Assistant |
| F10 | Seeing revisions eat the margin early | Rounds this client usually asks for, times the hours one round really takes, over work due in the next three weeks. Shown as hours, and as what an hour earns when the retainer is known | Agency: Commercial (managers) |
| F11 | Bulk changes in one sentence | Ctrl/Cmd+K. Finds records across the person's clients, reads live workload, proposes the changes, runs them in order, keeps a record, and can undo | Assistant |
| F12 | Feeling alive, staying simple | Hover previews on calendar days and slots, live previews while dragging, numbers that count to their new value, one settle on success. Sign-in checks the session first and never loses what was typed | Everywhere above |

## Answers to things the requirements leave open

- **"Everyone on the agency side"** is everyone who works on that client, not the whole company.
- **"Just one email"** is one per client and month.
- **Clients assigning tasks.** A client can give a task to someone on their own side. Choosing the agency sends it as a
  request without an owner; a project manager gives it one. Agency staff can add private tasks for colleagues.
- **Forwarding** goes to people on the same account, or into another conversation there. Something only the agency can
  see can't be forwarded to where a client could read it.
- **Realistic finish is private to the agency.** It says how late the agency usually runs.
- **Undo** puts each record back only if nobody changed it since. Anything that can't go back is listed.
- **Ads team, lowest workload**: people whose job title matches, then the least booked time this week.

## Motion

Taste, GSAP, Awwwards and LottieFiles motion-design guidance (all under `.agents/skills` or installed) agree on this for a
working tool: one curve (`--ease`), three lengths (120 ms feedback, 220 ms change, 340 ms panels), movement that explains
where something went, and no movement for people who ask for less.

## Data

Migration `0008_work_tools.sql`, additive. New tables: `meeting_responses`, `sent_alerts`, `work_slots`, `operator_runs`,
`operator_steps`. New columns on `messages`, `files`, `meetings`, `tasks`, `client_profiles`, `agency_settings`.
