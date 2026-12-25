# Task: make the agency side as good as the client side

**Goal.** Redesign the nine agency areas (`/agency/*`) so they look, feel and move like the client portal (`/w/[client]/*`). Each area gets its own design, built from the same kit the client screens came from. No working feature is lost.

**Status.** The study is finished. The grouped menu (5.10) is built and tested. No area has been redesigned yet. Sections 1 to 4 describe what exists. Sections 5 to 8 are proposals: change anything you like before setting this as the goal.

**About the screenshots.** They come from the real portal running on a private copy with made-up test data. They sit in `references/ui-parity/`, which git ignores, so the pictures only open on this computer.

---

## 1. Why the client side is better

Both sides already share the same colours, fonts, top bar and page transitions. The difference is how the pages are designed.

| | Client side | Agency side |
| --- | --- | --- |
| Starts from | The person: "Hello, Arjun" | The database: a title, a filter bar and a bordered box |
| The main thing on the page | A picture that is the answer (radar, tubes, chart, artwork) | Rows of text with small grey buttons |
| What it tells you | What needs you, what is waiting because of it, one next step in pink | A list of records, all with the same weight |
| Movement | Tells you something: what is late, what moved, what is over | A side panel sliding in and fading, for all nine areas |

**The rule: unique and alive.**

- **Unique.** Cover the page title. You should still know which page you are on.
- **Alive.** It responds to you and to real data. Every movement tells you something; none is decoration.

**The proof is already in the product.** The same project manager sees a far better page when they open a client's own Overview. It greets them, says what is stuck and gives one pink next step:

![The client Overview, seen by the agency project manager](references/ui-parity/agency/desktop/client-portal-as-agency.png)

Compare the agency's own Today page, for the same person on the same day:

![Agency Today](references/ui-parity/agency/desktop/today.png)

---

## 2. Everything on the client side

Not every client page is a showpiece. **Signature** pages have their own design and set the standard. **Plain** pages are tidy tables, cards or forms, and are not the bar to aim for.

### 2.1 Signature pages

#### Overview: "What needs me?"
![Overview](references/ui-parity/client/desktop/overview.png)
- Greeting, then three lanes: Needs your attention, Next seven days, Blockers. Each has a count.
- Each card gives the thing, its date, **what waits because of it**, and the next step in pink.
- "Waiting on client" is amber and "Waiting on agency" is blue, so blame is never vague.
- Figures without data show "—", never a made-up zero.
- Pointing at a card swaps the cursor for a gloved hand and turns the card's edge pink.
- Also: [light](references/ui-parity/client/light/overview.png) · [phone](references/ui-parity/client/mobile/overview.png) · [gloved hand](references/ui-parity/client/interactions/hand-cursor.png)

#### Approval Studio: "What do I need to look at?"
![Approval Studio](references/ui-parity/client/desktop/approvals.png)
- The artwork is the card. The words sit underneath: version, status, due date, revision rounds.
- Also: [history](references/ui-parity/client/desktop/approvals-history.png) · [light](references/ui-parity/client/light/approvals.png) · [phone](references/ui-parity/client/mobile/approvals.png)

#### Version Viewer: "Is this right, and what should change?"
![Version Viewer](references/ui-parity/client/desktop/version-viewer.png)
- Versions on the left, artwork in the middle, comments and the decision on the right.
- The mouse wheel or the arrow keys step through versions. Pins mark the exact spot on the artwork.
- One pink button: Approve.

#### Risk Radar: "What is about to go wrong?"
![Risk Radar with one item open](references/ui-parity/client/interactions/risk-evidence.png)
- Distance from the centre **is** the working days left. Each slice is a kind of risk.
- Filled red means act now. A yellow outline means watch.
- The beam sweeps once, items appear as it passes, then it rests.
- The picture and the list are linked. Pointing at a row lights its dot. Clicking a dot opens its evidence, who owns it, and one action.
- Also: [full page](references/ui-parity/client/desktop/risk.png) · [light](references/ui-parity/client/light/risk.png) · [in motion](references/ui-parity/motion/risk.png)

#### Scope of Work Check: "Are we inside what was agreed?"
![Scope tubes](references/ui-parity/client/desktop/scope-tubes.png)
- One block is one unit of work, the same size in every tube, so heights can be compared at a glance.
- Approved extras raise the rim in green. Anything past the rim lands crooked, in pink, and rings a bell.
- Above it: a purple light-ribbon header with a frosted card, switching between Delivered and Remaining.
- On phones the tubes lie on their side and fill from the left.
- Also: [full page](references/ui-parity/client/desktop/scope.png) · [light](references/ui-parity/client/light/scope.png) · [phone](references/ui-parity/client/mobile/scope.png) · [in motion](references/ui-parity/motion/scope.png)

#### Gantt Chart: "If this moves, what else moves?"
![Gantt Chart](references/ui-parity/client/desktop/gantt.png)
- Drag a bar and everything that depends on it glides along. The old place stays as a dashed ghost.
- It is only a preview. Two cards below give the exact dates and what would move.
- Also: [light](references/ui-parity/client/light/gantt.png) · [in motion](references/ui-parity/motion/gantt.png)

#### Overall Calendar: "What happens when?"
![Overall Calendar](references/ui-parity/client/desktop/calendar.png)
- Rounded day tiles, colour-edged events, a blue outline on today. Picking a day slides a drawer over the grid.
- On phones each day shows one dot instead of squeezed text.
- Also: [a day open](references/ui-parity/client/interactions/calendar-day.png) · [light](references/ui-parity/client/light/calendar.png) · [phone](references/ui-parity/client/mobile/calendar.png)

#### Campaign Calendar: "What goes live, and where?"
![Campaign Calendar](references/ui-parity/client/desktop/campaigns.png)
- Same tiles, with campaign names in pink and lists for "This month" and "Not scheduled yet".

#### Reports & Collaboration: "How are we working together?"
![Reports](references/ui-parity/client/desktop/reports.png)
- Four headline figures, a ring, rate bars, and lost time split by side.
- Says "No eligible items" instead of showing a false 0%.
- Also: [light](references/ui-parity/client/light/reports.png) · [phone](references/ui-parity/client/mobile/reports.png)

### 2.2 Plain pages

| Page | What it is | Screenshot |
| --- | --- | --- |
| Briefs & Requests | A table with status labels | [desktop](references/ui-parity/client/desktop/briefs.png) · [phone](references/ui-parity/client/mobile/briefs.png) |
| One brief | A form that says "5 required inputs still needed" | [desktop](references/ui-parity/client/desktop/brief-detail.png) |
| My Projects & Tasks | Cards with progress bars | [desktop](references/ui-parity/client/desktop/projects.png) · [phone](references/ui-parity/client/mobile/projects.png) |
| One project | Tabs: Tasks, Deliverables, Activity, Chat | [tasks](references/ui-parity/client/desktop/project-detail.png) · [deliverables](references/ui-parity/client/desktop/project-deliverables.png) · [activity](references/ui-parity/client/desktop/project-activity.png) · [chat](references/ui-parity/client/desktop/project-chat.png) |
| Timeline & Blockers | Original, forecast, agreed and actual dates | [desktop](references/ui-parity/client/desktop/timeline.png) |
| Files & Brand Hub | Folder tiles | [desktop](references/ui-parity/client/desktop/files.png) |
| Meetings & Decisions | Agendas, decisions, follow-ups | [desktop](references/ui-parity/client/desktop/meetings.png) |
| Social Media Report | A report page | [desktop](references/ui-parity/client/desktop/social-report.png) |
| Inbox | Five tabs; you can put your actions in your own order | [actions](references/ui-parity/client/desktop/inbox-actions.png) · [chats](references/ui-parity/client/desktop/inbox-chats.png) · [a conversation](references/ui-parity/client/desktop/inbox-conversation.png) · [notifications](references/ui-parity/client/desktop/inbox-notifications.png) · [reminders](references/ui-parity/client/desktop/inbox-reminders.png) · [phone](references/ui-parity/client/mobile/inbox-chats.png) |
| People on this account | Two cards | [desktop](references/ui-parity/client/desktop/team.png) |
| Help & Support | Topic cards | [desktop](references/ui-parity/client/desktop/help.png) |

### 2.3 Around the pages

| Piece | What it does | Screenshot |
| --- | --- | --- |
| Top menu | A white panel opens under each word and **slides** from one to the next, changing height. Big icon tiles; the letters roll. | [Approvals](references/ui-parity/client/interactions/nav-approvals.png) · [Projects](references/ui-parity/client/interactions/nav-projects.png) · [Calendar](references/ui-parity/client/interactions/nav-calendar.png) · [Resources](references/ui-parity/client/interactions/nav-resources.png) · [Insights](references/ui-parity/client/interactions/nav-insights.png) · [phone](references/ui-parity/client/mobile/menu.png) |
| Inbox, assistant and account menus | The same panel, with live counts | [Inbox](references/ui-parity/client/interactions/nav-inbox.png) · [assistant](references/ui-parity/client/interactions/nav-assistant.png) · [account](references/ui-parity/client/interactions/nav-account.png) |
| Ask AI | Ctrl+K blurs the page. A short live briefing, four starter questions, and a promise that it never changes anything. | [open](references/ui-parity/client/interactions/ask-ai.png) |
| Opening animation | The pink cat wakes, the name appears, the screen tears open | [cat](references/ui-parity/client/startup/preloader-1.png) · [name](references/ui-parity/client/startup/preloader-2.png) · [tear](references/ui-parity/client/startup/preloader-3.png) |
| Landing page and log-in | Moving purple ribbons; log-in opens over a blur | [top](references/ui-parity/client/startup/landing.png) · [whole page](references/ui-parity/client/startup/landing-full.png) · [log-in](references/ui-parity/client/startup/log-in.png) |
| Light and dark | Cards fade across one after another; artwork never changes colour | [in motion](references/ui-parity/motion/theme.png) |
| Page not found | The cat again | [404](references/ui-parity/client/interactions/not-found.png) |

---

## 3. How those sections were made

The tools were built first in `Client_Portal_Agent_Kit/workshop`, then copied into the portal and adjusted. **Never edit the kit or `files/`.** Copy a piece and note where it came from at the top.

| Piece | What changed for the client portal | Used by the agency today? | In motion |
| --- | --- | --- | --- |
| Risk radar | Nothing | No | [frames](references/ui-parity/motion/risk.png) |
| Scope tubes | "Price the extra" form taken out; the purple header and the table added | No. Only its settings form is used | [frames](references/ui-parity/motion/scope.png) |
| Gantt | Rows grow for long names; "agreed revision" marker and monthly template added | No | [frames](references/ui-parity/motion/gantt.png) |
| Version viewer | Rebuilt as a smaller viewer plus the pin tool | Only through the client's page | [frames](references/ui-parity/motion/version-viewer.png) |
| Movable lists | Nothing | **Yes**: Production, Team | [frames](references/ui-parity/motion/lists.png) |
| Quality check | Connected to real versions; the logo check now runs when asked | **Yes**: Production | [frames](references/ui-parity/motion/quality.png) |
| Gloved hand | Learned to point as well as grab | **Partly**: grabbing only | [hand](references/ui-parity/client/interactions/hand-cursor.png) |
| Light and dark | Nothing | **Yes** | [frames](references/ui-parity/motion/theme.png) |
| Opening animation, Ask AI | Small changes | No | [frames](references/ui-parity/motion/preloader.png) |
| Time blocks | Not copied into the portal | No | [frames](references/ui-parity/motion/time.png) |
| Chat sphere | Not copied into the portal | No | [frames](references/ui-parity/motion/chat.png) |

The kit itself labels the time blocks and the quality check **"Agency desk"**. They were meant for this side.

### The recipe every good piece follows

1. **One picture per tool, and position or size is the data.** Not a chart beside the data.
2. **Picture and list are linked** both ways.
3. **Every warning has evidence, an owner and one action.**
4. **Movement plays once, then rests.** Most of it lasts 0.2 to 0.5 seconds. Numbers roll when they change.
5. **Dragging always has another way:** buttons, arrow keys or a field.
6. **With reduced motion on**, there is a still version that says the same thing.
7. **Phones get their own layout**, not a squeezed one.
8. **Empty pages are calm and specific:** "Everything is within scope."
9. **Colours keep their meaning.** Pink is your action, a what-if or over the limit. Blue is agency, amber is client, green is done, red is danger.

### Client faults not to copy

- The Ask AI button covers content, on desktop and on phones.
- Rough text such as "2026-09" and "web_banners".
- Dates that wrap onto a second line in Timeline; the Briefs table is cut off on phones.
- Reminder and notification rows touch the edge of their card.

---

## 4. The agency side today

| Area | What is wrong | Screenshot |
| --- | --- | --- |
| **Shell** | ~~Nine plain links, so the sliding menu panel never opens.~~ **Fixed**, see 5.10. Still missing: Ask AI (Ctrl+K does nothing) and the opening animation. | [Ctrl+K](references/ui-parity/agency/interactions/ctrl-k.png) · [old phone menu](references/ui-parity/agency/mobile/menu.png) |
| **Today** | Six stacked boxes of near-identical rows. No greeting, no "what waits because of this", no single next step. | [desktop](references/ui-parity/agency/desktop/today.png) · [everyone](references/ui-parity/agency/desktop/today-everyone.png) · [phone](references/ui-parity/agency/mobile/today.png) |
| **Clients** | Two small cards on an empty page. Health is a label and a sentence. | [all](references/ui-parity/agency/desktop/clients.png) · [one](references/ui-parity/agency/desktop/clients-one-client.png) · [contacts](references/ui-parity/agency/desktop/client-contacts.png) · [notes](references/ui-parity/agency/desktop/client-notes.png) · [delays](references/ui-parity/agency/desktop/client-delays.png) · [sharing](references/ui-parity/agency/desktop/client-sharing.png) |
| **Intake** | Three columns of text cards. The two-hour review limit, the most urgent rule here, is not shown as time running out. | [desktop](references/ui-parity/agency/desktop/intake.png) · [a brief](references/ui-parity/agency/interactions/brief-panel.png) |
| **Production** | The best one: artwork and dragging. But the artwork is cropped, columns are uneven and filters take a whole row. | [desktop](references/ui-parity/agency/desktop/production.png) · [a creative](references/ui-parity/agency/interactions/creative-panel.png) |
| **Schedule** | A long table with a thin track on each row. No links between tasks and no dragging, though the Gantt exists. | [desktop](references/ui-parity/agency/desktop/schedule.png) · [a task](references/ui-parity/agency/interactions/schedule-panel.png) |
| **Commercial** | Thin flat bars and a table, though the scope tubes exist. | [all](references/ui-parity/agency/desktop/commercial.png) · [one](references/ui-parity/agency/desktop/commercial-one-client.png) |
| **Team** | Two bars, then an empty page. | [desktop](references/ui-parity/agency/desktop/team.png) |
| **Reporting** | Boxes of links. Nothing shows what the client will receive. | [all](references/ui-parity/agency/desktop/reporting.png) · [one](references/ui-parity/agency/desktop/reporting-one-client.png) |
| **Admin** | A table. Reasonable for settings, but changing the monthly dates shows no result. | [desktop](references/ui-parity/agency/desktop/admin.png) |

---

## 5. Proposed design for each area

Each one names its question, its picture, how it is alive, and the data it uses. That data is already in the portal unless marked **New**.

### 5.1 Today: "What do I do next?" → the day line
- "Hello, Priya", then **one large next step** in pink, with what is waiting because of it.
- Below, today's working hours drawn as a line with a pink "now" marker. Work sits at the time it is due. Overdue work piles up on the left; undated work waits in a tray underneath.
- Then three lanes: Needs you, With the client, Next seven days.
- **Alive:** the marker moves. Finishing something drops it off the line and the next step takes its place.
- **Uses:** the existing Today list. **New:** a "what waits because of this" sentence for each kind of item.

### 5.2 Clients: "Which client needs me?" → a radar of clients
- The kit's radar, but **each slice is a client**. Distance is still working days left.
- Pointing at a client's card lights its slice. Clicking a dot opens the evidence and one action.
- A client's own page opens with that client's radar and next step. The tabs stay.
- **Alive:** one sweep on arrival. "Scan again" checks again.
- **Uses:** health and its reasons, and the risk check that already runs for one client. **New:** run it for every client the person can see, and let the radar take clients as slices.

### 5.3 Intake: "What is running out of time?" → the two-hour ring
- Every brief waiting for review has a ring that empties over its two working hours. Outside the client's hours it pauses and says when it restarts.
- Each brief shows its inputs as blocks: solid when received, dashed when missing.
- **Alive:** the ring drains, then turns red. Accepting a brief fills the last blocks and sends the card to Accepted.
- **Uses:** review deadline, client working hours, missing inputs.

### 5.4 Production: "Where is each piece, and what does it need?" → the artwork wall
- Keep the five lanes, dragging and move buttons. Show **whole artwork**, as Approval Studio does, at one even card height.
- Older versions peek out behind the current one, so revisions can be seen without opening anything.
- The Quality lane opens the kit's checking desk, with its scan passing over the artwork.
- Filters shrink to one line and only show what is switched on.
- **Uses:** everything already on the board.

### 5.5 Schedule: "If this slips, what else slips?" → the live Gantt
- The client's Gantt with the agency's internal dates added. Dragging previews; then two buttons: **Set our internal date** or **Ask the client for this date**.
- "If a brief is late" becomes a slider. Drag to three days late and watch the plan move, with any broken promise in pink.
- The current table stays as an "Exact dates" view. Delays keep their own tab.
- **Rule kept:** the date promised to the client only changes when they agree.
- **Uses:** the schedule, new-date requests and the existing late-brief calculation.

### 5.6 Commercial: "Who is over, and what is that worth?" → tubes that spill
- A row of scope tubes for each client. Work in progress shows as outlined blocks, so a spill is visible **before** it happens.
- A pink block opens "Price the extra" beside it. Once the client approves, the rim rises in green.
- **Uses:** contracted, delivered, in progress, waiting and priced extras. Prices stay hidden from people who are not managers.

### 5.7 Team: "Who has room?" → the week in blocks
- A column for each person. Each piece of work is a block **as tall as its hours**. A line marks the time they have; anything above it is pink.
- Time off lowers the line. Work with no estimate is a dashed block, not a guess.
- Drag a block to a colleague to hand it over, or use the button. Both columns settle at once.
- **Uses:** estimates, weekly hours, time off, assignments. This shows **planned** time, because the portal records no worked hours.

### 5.8 Reporting: "Who lost the time, and what will the client read?" → the tug of war
- One rope for each client. Hours lost by the client pull it one way in amber; hours lost by the agency pull it the other way in blue. The knot shows the balance.
- Writing a report shows the client's page beside it, updating as you type.
- **Uses:** lost time by side, deadlines kept, report drafts. A client with no data gets a slack rope and a sentence, never a zero.

### 5.9 Admin: "What are the rules?" → the drawn month
- Stay calm: settings should be plain and quick.
- One picture: the monthly plan drawn as a strip. Change "brief due on the 22nd" and watch every later date shift before saving.
- **Uses:** the monthly template rules that already exist.

### 5.10 The shell
- **Done:** the nine areas are grouped like the client menu, with the same sliding panel. Someone who can see only one page of a group gets a plain link to it.

  | Menu word | Opens |
  | --- | --- |
  | Today | The page itself, with the overdue count |
  | Clients | All Clients, Commercial (managers) |
  | Work | Intake, Production, Schedule |
  | Agency | Team, Admin (managers) |
  | Insights | Reporting, Delays by Side |

  ![The grouped agency menu](references/ui-parity/agency/menu/work.png)

  Also: [Clients](references/ui-parity/agency/menu/clients.png) · [Agency](references/ui-parity/agency/menu/agency.png) · [Insights](references/ui-parity/agency/menu/insights.png) · [phone](references/ui-parity/agency/menu/phone.png)
- Show live counts in the panels, such as Production → 5 in progress. **New:** those counts.
- Bring in Ask AI and Ctrl+K, the opening animation and the pointing hand.
- Place the Ask AI button where it covers nothing.

---

## 6. Choices I made for you

Change any of these before setting the goal.

| Question | What I assumed | Why |
| --- | --- | --- |
| Can Ask AI answer about all clients at once? | One client at a time | It works that way now; mixing clients needs its own privacy work |
| Copy the kit's timer, to record worked hours? | Leave out | It needs new storage, and people would have to start using it |
| Copy the kit's chat sphere? | Leave out | The client side does not have it either |
| Fix the client faults in section 3? | Leave alone | This task is the agency side; I would list them separately |

---

## 7. Order of work

1. **Shell and shared parts:** ~~grouped menu~~ (done), counts in the panels, Ask AI, opening animation, next-step card, one filter line.
2. **Today** and **Production**, which the team uses most.
3. **Schedule** and **Commercial**, where the pieces already exist.
4. **Clients** and **Intake**.
5. **Team** and **Reporting**.
6. **Admin**, then a last pass over all nine side by side with the client screens.

Each step is finished, tested and photographed before the next one starts.

---

## 8. Finished means

**For every area**
- [ ] Cover the title: the page is still recognisable, and it is not a copy of another area.
- [ ] One clear next step in pink. Nothing else on the page competes with it.
- [ ] Every movement tells you something, plays once and rests.
- [ ] Checked by eye: desktop, phone, light, dark, empty, very full, and very long names.
- [ ] Works by keyboard alone, and with reduced motion on.
- [ ] Nothing scrolls sideways by accident, and no button covers content.
- [ ] Before and after screenshots saved beside the client ones.

**For the whole task**
- [ ] Every action available today still works. Names that the tests and screen readers rely on stay, such as "New creative", "Send to client", "Send price", "Create the work" and the "To make" lane.
- [ ] Permissions are unchanged: agency people never approve for the client, nobody reviews their own work, and prices stay with managers.
- [ ] No made-up numbers. Missing data says so.
- [ ] These pass: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:db`, `npm run build`, `npm run test:e2e`.
- [ ] New tests for the new parts: client slices on the radar, the two-hour ring, block heights, and date requests from the Gantt.

**Working safely**
- Read `AGENTS.md`, `AGENCY_DECISIONS.md` and the Next.js guide in `node_modules/next/dist/docs/` before writing code.
- Test only on a private database. `../.env` points at the live one.
- Another assistant works in this same folder. Leave its changes, port 54329 and `.data/` alone.
- Commit or publish only when asked.

---

## 9. What this study did not cover

- The agency quality-check desk was not photographed, only the kit's version of it.
- The agency phone screenshots and most agency pop-up shots have a cookie notice over part of the page. That is my capture, not a design fault.
- There are no agency screenshots in light mode.
- In the full-page Scope picture the tube rims look too low. On a normal screen they sit at the top, as in the picture in section 2.1.
