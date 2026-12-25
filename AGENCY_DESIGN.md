# Chlear agency dashboard

## Comparison and intent

The signed-in client starts on a greeting, three short lanes, project progress and a metric strip. The agency starts with seven filter buttons and rows of repeated Assign, Done and Open controls. The agency menu omits Calendar, Resources, project tools and conversations. Its client link opens a second set of menus. These are the main sources of visual and navigation friction.

Keep the client portal as the visual reference. Extract the live Overview and Calendar components so both roles render the same units. Keep the existing type, grey surfaces, pink action colour, theme switch, icon tiles, hand cursor, menu choreography, view wipe and assistant. Use the workshop's interaction patterns for lists, panels and start-up. Keep prototype data in the kit.

## Information architecture

One set of primary sections follows an agency user between portfolio and account pages. The existing URLs remain valid. An account-specific destination uses the current account, opens the sole authorised account or asks which client to open. No role switch. A return to all clients is always available.

| Section | Work inside |
| --- | --- |
| Overview | Personal priorities, seven-day calendar, blockers, projects, counts. Open the full queue to assign, start, complete or follow up. |
| Approvals | Approval Studio, Briefs & Requests with agency intake actions, reviews and release checks. Keep final client decisions with client approvers. |
| Projects | Projects and tasks, production board, timeline and blockers, Gantt, risk and scope. Preserve private work labels. |
| Calendar | Overall Calendar for all assigned clients or one, Campaign Calendar for one account, internal schedule and date proposals. |
| Resources | Files & Brand Hub, Meetings & Decisions. Use the same upload, meeting and follow-up components. |
| Insights | Shared reports, social media reports, agency publishing and delays by side. |
| Agency | Client portfolio, team workload, manager-only commercial and setup tools. |
| Utilities | Inbox with actions, conversations and notifications. Search and the account-scoped assistant. Account, theme, consent and sign out. |

## Screens and interaction

* **Overview** uses the client three-column grid at desktop, two columns at tablet and a single reading order on phones. Show up to four entries per lane before disclosure. Name the client on mixed lists. Keep the clock and client picker in the heading. Open the record from a card, with an explicit route to all actions. Keep the queue and its original deep links, with a compact row and inline controls on demand.
* **Calendar** shares the real month grid, event filter, day drawer and links. Include each authorised client's events and local times, identify the client, and support changing months, today, day selection, Escape and focus return. Keep filters in the URL. Give date changes and campaign planning their own destinations.
* **Clients** supports search and health filtering beside the directory. Keep the selected client and drill into its existing contacts, notes, sharing and delay history. **Briefs** prioritises review and waiting states. Tuck unrequested campaigns behind a count. **Production** retains keyboard and pointer movement. Offer a compact list for scanning and phone use. Keep owner and project filters with the results.
* **Schedule** connects internal milestones to the calendar and Gantt. **Commercial** prioritises requests that need pricing, with delivery detail per account. **Team** separates load and assignment, with week controls next to capacity. **Reporting** separates writing and publication from shared analytics. **Admin** separates client, membership, template and change panels. Keep setup prompts compact. On narrow screens stack table cells with labels and keep actions reachable.
* **Motion** uses the portal's existing navigation and route transitions. Apply scoped GSAP to incoming work and control selection. Use a short decelerating reveal, a small stagger and subtle icon movement on hover and keyboard focus. Do not replay on polling, delay input or override scrolling. Respect reduced motion. Retain Escape, direct URLs, Back, visible focus and native touch.
* **Reliability** uses the standalone Next.js portal at 9a9246b plus the in-progress agency implementation, SQL migrations through 0007 and existing agency/account guards. Keep the portal's current identity and mail services. Reuse server queries for project counts, blockers and calendar dates. Never infer approval rights, substitute a missing KPI or send work to an unselected account.

## Review plan

Compare synthetic client, manager and team sessions at 1440 and 390 pixels, with a 320 pixel stress check. Test keyboard and touch, dark and light, reduced motion, long names, no matches, API failure and retry, account boundaries, cross-page selection and stale drafts. Run unit, isolated database, production build and relevant browser suites. Keep review images and local checkouts outside public assets.

## Client page and component inventory

These destinations use the same account pages under `/w/[clientId]`. Keep the chosen account's name and the agency navigation available. Keep decisions, inputs, files and private work behind their existing guards.

| Client path | Agency use and adjacent controls |
| --- | --- |
| `/`, `/overview` | Existing account home. The agency landing combines assigned accounts and uses the same cards, project rows and metrics. |
| `/approvals`, `/approvals/[deliverableId]` | Pending and historical versions, slides, comparison, pins and replies. Brand review and QA happen in Production. |
| `/briefs`, `/briefs/[id]` | Receipts, requests, files and clarification history. Intake retains request, review, accept and return actions. |
| `/projects`, `/projects/[workflowId]` | Shared project list, task list and board, planning, activity and project or task conversations. Open the same task from the calendar. |
| `/timeline` | Inspect a wait, its owner and impact. Schedule handles internal dates and proposals. |
| `/gantt` | Use the live what-if view with drag and keyboard date entry. |
| `/risk` | Project risk radar with its existing thresholds. |
| `/scope` | Scope ledger, overflow and changes. Commercial adds contracts, pricing and conversion to work. |
| `/calendar` | Reuse the grid and day drawer in the agency calendar with an account filter. |
| `/campaigns` | Campaign calendar, content slots and publication state. |
| `/files` | Brand Hub, uploads, references, approved assets and guarded downloads. |
| `/meetings` | Participants, decisions and follow-up tasks. |
| `/reports` | Collaboration, scorecard and published reports. Keep internal drafts separate. |
| `/social-report` | Existing PDF and social metrics workflow. |
| `/inbox` | Pending actions, chats, notifications, mentions and reminders. Deep links keep the thread or decision. |
| `/team` | People on one account. Agency Team shows internal load and availability. |
| `/help` | Account-aware help and read-only assistant. Choose an account before asking. |
| `/agency` | Honour old record links by redirecting to the existing agency desks. |

The workshop also contains a time-tracking prototype. The current portal has no matching live time-entry route. Keep availability, estimates and logged time distinct. Do not import its demo store, role toggle or example hours.

## Local design references

In `.data/design-repos/` the checkouts are Taste bada7b7, GreenSock GSAP skills aed9cfd, Awwwards Animations c92d00b and LottieFiles Motion Design d77a9fc. Use the repository's Taste workspace guide and GSAP React lifecycle. The companion kit is at `../Client_Portal_Agent_Kit/workshop`. Its seven reference files match the portal copies. Reuse finished navigation and transitions through `components/kit`. Leave `../files` unchanged.

## Agency tools: detailed design

Every agency screen gets one tool that shows its main question as a picture you can work in, beside the list it belongs to. Everything here lives in agency files. Client pages and shared client components are imported unchanged or copied into `components/agency`, never edited.

Rules for every tool:

* One picture per screen, and only where position or size carries the meaning.
* The picture and the list are linked both ways. Point at one and the other lights up; press one and the other opens.
* Every warning states its evidence, who owns it and one next step.
* Anything that can be dragged can also be done with a button or the keyboard, and shows the result before it is let go.
* Colour means the same everywhere: pink is your action, blue is the agency, amber is the client, green is done, red is late or over the limit.
* Motion runs once, 200 to 450 ms, then rests. It never replays on a refresh. Reduced motion gets the same screen without movement.
* A figure that isn't known is written in words. It is never drawn as zero.

| Screen | Question | Tool | Interaction | Phone |
| --- | --- | --- | --- | --- |
| Overview | What needs me? | The client's three lanes, projects and figures. The six projects with most open trouble come first. | Show all projects on demand. | One column. |
| Clients | Which client needs me first? | Radar with one slice per client. The pink ring is today, later work sits further in, and the edge is two working days ahead. Each blip is a late input, a deadline, an approval, revisions or extra scope. | Point at a slice or row to link them. Press a blip to open that client's evidence and next step. Search and health filter both views. | Radar above the list. |
| Brief intake | How long do I have, and what is missing? | A ring that empties over the client's review limit in working time, and one mark per required input. | The card opens the brief. | Cards in one column. |
| Production | Where is each creative? | The board, with whole artwork. Long columns scroll inside the board. | Drag, or use the grip and arrow keys. | Columns snap sideways. |
| Schedule | What moves if this moves? | The client's Gantt with real tasks, private ones included. | Drag a bar, see what else moves, then open the date panel with that date filled in. Nothing changes until it is saved or the client accepts it. | Same chart, scrolls sideways. |
| Commercial | Are we over the contract? | Tubes filled with delivered units, units being made, agreed space, approved extras and extras waiting for an answer. | Choose a client, press a tube for its numbers and next step. A table holds the same figures. | Tubes lie on their side. |
| Team | Who has room? | Each person's week as blocks as wide as their hours, against a line for the time they have. | Drag a block to a person and see both totals change first. Or open the block and choose a name. | Tap a block and choose a name. |
| Pending actions | When does it pile up? | A two-week line of deadlines. | Press a day to filter the list. | Scrolls sideways. |
| Prepare reports | Which month is missing? | Clients by the last six months: published, draft or nothing yet. | Press a cell to open it or start that report. | Scrolls sideways. |
| Delays by side | Who is losing time? | One line per client with the client's hours to the left and the agency's to the right. | Opens that client's delays. A table holds the same figures. | Same, with names above. |
| Admin | When does each client work? | The working week drawn as seven days. | Opens the client's setup. | Stacked rows. |

Limits: the radar shows the eight clients with the most urgent signals and up to six blips each; the list always holds everything. Work on clients a person can't see counts towards a colleague's hours without being named. Someone who isn't on a client can't be given its work, and the row says so while dragging. Prices stay with project managers.

## Agency tools: where they live

| Tool | File |
| --- | --- |
| Client radar and list | `components/agency/ClientRadar.tsx`, `AllClients` in `Clients.tsx`, data from `/api/portal/agency/radar` |
| Contract tubes | `components/agency/ScopeTubes.tsx`, `Contracts` in `Commercial.tsx` |
| Plan | `components/agency/SchedulePlan.tsx` around the unchanged `components/gantt/Gantt.tsx` |
| Week blocks | `components/agency/WeekBlocks.tsx` |
| Review ring, input marks, artwork, two-week line, report grid, delay bars, working week | `components/agency/pictures.tsx` |
| Styles | `components/agency/tools.css`, agency classes only |

The agency menu uses the client sections (Overview, Approvals, Projects, Calendar, Resources, Insights) with the agency pages added under each, then Agency. Pending actions belongs to the inbox, as it does for a client.
