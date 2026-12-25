# How the portal works

The assistant reads this file through its `read_guide` tool. Each part starts with a line of facts:
who it is for (`client`, `agency` or `both`), and the pages it explains. A client never receives an agency part.
When a screen changes, change its part here. `tests/unit/guide.test.ts` fails when a page has no part.

## basics · Finding your way
for: both · pages: /help

- The menu at the top holds Overview, Approvals, Projects, Calendar, Resources and Insights. Agency staff also have Agency.
- The inbox icon holds Pending Actions, All chats, Notifications, Mentions and Reminders. The number counts what needs you.
- The star icon, "Ask AI" in the corner or Ctrl K (⌘K on a Mac) opens this assistant from any page.
- The person icon holds the account switcher, dark mode and sign out.
- Pink marks something that needs you. Green is done. Red is late. Blue is the agency's side and amber is the client's side.
- A figure that is not known is written in words. It never shows as zero.

## signin · Signing in
for: both · pages: /

1. Open the portal and choose Log in.
2. Use Google when it is offered, or your email and password. There is no open sign-up: a project manager adds you first.
3. With several clients, choose one. With one, you go straight in.
- After a session ends you sign in again and return to the page you were on.
- If an email isn't recognised, ask your project manager to check the address on Admin, People and roles.

## assistant · Asking the assistant to do things
for: both · pages:

- Type or press the microphone and speak for up to a minute. The recording is turned into text, used once and never kept.
- Questions get an answer from the portal's own records. Requests to change something get a card called Review & execute.
- The card lists every change with the value before and after. Nothing happens until Execute is pressed.
- Each line can be left out or changed. A line that needs an answer says so.
- Names don't have to be exact. The closest match is shown so it can be checked.
- Undo puts back everything nobody has touched since. A reminder that was sent stays sent.
- It can change task status, hand over work, move dates, add tasks, leave notes, remind the client's approver, set reminders and plan calls.
- It can't approve artwork, accept a price, agree to a new date or accept a brief. Those are decisions for a person on the page itself.

## overview · Overview
for: client · pages: /overview

- "Needs your attention" lists what waits for you, overdue first, with the owner and the next step.
- The next seven days and the health of each project follow below.
- Select a row to go straight to the thing that needs you.

## approvals · Approval Studio
for: both · pages: /approvals

1. Open a creative from Pending review.
2. Select the artwork to drop a numbered pin, or use "Add comment at position" with the keyboard. Write the comment there.
3. Choose Approve, or Request changes with one note that covers everything.
- Approve is always for the exact version on screen, and gives a receipt.
- Request changes counts as one revision round. Comments alone don't count.
- Approved & history keeps every version and decision. Two versions can be compared.
- Only client users with the right to approve can decide. The agency never decides for a client.

## briefs · Briefs & Requests
for: both · pages: /briefs

1. Open the monthly brief, or choose Start request for something extra.
2. Fill in the inputs. The draft saves by itself and stays private.
3. Share partial sends what is there. Submit complete needs all five core inputs. "No offer", "No relevant dates" and "No paid spend" are valid answers.
4. The agency accepts it or asks for clarification.
- The receipt shows when it arrived and what is still missing.
- A client can't accept their own brief. That is the agency's part.

## projects · My Projects & Tasks
for: both · pages: /projects

- Open a project to see Tasks, Deliverables, Activity and Chat. Agency staff also have Plan.
- Tasks show as a Board or a List. A client can finish the tasks that are theirs.
- The project chat is read by both sides once the project is shared. Agency-only tasks are marked Private.

## comments · Comments and chat
for: both · pages:

- Attach files up to 30 MB with the paper clip. They are checked, then also appear in Files.
- The microphone records a voice note of up to a minute.
- Hover a message, or hold it on a phone, for Reply, Copy, Forward and Make a task.
- Make a task turns the message into work. A client can send it to the agency, which then chooses the owner and the date.
- Forward sends it to people on the same client only. An agency-only message can't be forwarded to a client.
- Select words and choose the link button to add a link. Type @ to mention someone.

## timeline · Timeline & Blockers
for: both · pages: /timeline

- Original dates never change. Forecast is worked out from what comes before and the working calendar. Agreed dates appear when a client accepts a new date.
- When the agency proposes a new date, a client approver agrees or declines under Date changes.
- Raise a blocker when something is stuck. Everyone on the account is emailed. Mark it resolved when it clears.

## gantt · Gantt Chart
for: both · pages: /gantt

- Live projects shows each task as a bar with what it depends on. Drag a bar to try another date. Nothing is saved from a what-if.
- Monthly campaign template shows a standard month. A project manager can create the month from it.

## risk · Risk Radar
for: both · pages: /risk

- Lists what may go wrong: close deadlines, late dependencies, approvals that wait and scope that runs out. Each item links to its page.

## scope · Scope of Work Check
for: both · pages: /scope

- Compares contracted, delivered and remaining units for each month.
- A client asks for extra work with Request. The agency sends a price. A client with commercial approval chooses Approve this quote or Decline.

## calendar · Overall Calendar
for: both · pages: /calendar, /agency/calendar

1. Select a day to open it.
2. Choose Add to put a meeting, an event or a reminder on that day, and invite people from either side.
3. Someone who is invited chooses Accept, Another time or Decline.
4. When another time is suggested, the organiser chooses Move to this time, and everyone is asked again.
- Hover a day to see what is on it.

## campaigns · Campaign Calendar
for: both · pages: /campaigns

- Shows when each creative goes live and on which channel. The colour shows how far its review is.
- Agency staff set the date and channel, and use Confirm it went live afterwards.

## files · Files & Brand Hub
for: both · pages: /files

- Holds references, guidelines, approved artwork and files from comments. Every file is checked before anyone can open it.

## meetings · Meetings & Decisions
for: both · pages: /meetings

- Plan a meeting, invite people from either side and add an agenda. Invites go out by email.
- During or after it, write decisions and follow-ups. A follow-up with an owner appears in their Pending Actions. Make task turns it into work.
- The organiser or a project manager can use Mark as held or Cancel meeting.

## inbox · Inbox
for: both · pages: /inbox

- Pending actions is everything waiting for you, in an order you can change. Reading a notification doesn't finish an action.
- Reminders are private. When one is due you get a notification and an email.

## reports · Reports & Collaboration
for: both · pages: /reports

- Choose a project and period for on-time work, approval speed, revision rounds and delays by side.
- Download it as a PDF or CSV. "No eligible items" means there is nothing to measure yet.

## social-report · Social Media Report
for: both · pages: /social-report

- Shows published monthly figures for each platform beside the month before. A month without a report is marked as missing.
- Agency staff upload the report file, check the figures that were read from it, then publish.

## people · People on this account
for: both · pages: /team

- Lists who works on the account on both sides. A project manager adds people, sets who may approve and removes access.

## today · Today
for: agency · pages: /agency/today, /agency

- One list of what waits across all clients: briefs to review, work to check, answers, overdue work and requests from clients.
- Switch between Mine and Everyone. The search looks across every client you work on.

## intake · Brief intake
for: agency · pages: /agency/intake

1. Choose Request brief for a month. The client is told and it is due on the 22nd unless another date is set.
2. When it arrives, open it. A complete brief should be reviewed within two working hours.
3. Accept it and create a project or add it to one, accept some inputs, or ask for clarification.
4. Assign the work.
- Accepting is a project manager's job, or a reviewer they chose.

## production · Production
for: agency · pages: /agency/production

1. Create a creative and give it an owner, or choose I'll take this.
2. Add the files as V1 and send them for brand review.
3. A brand manager or project manager who didn't make it chooses Pass to quality check or Send back.
4. Finish the checks. Files must be clean and the size must match.
5. A project manager releases it to the client's approver with a date.
6. The client approves or asks for changes. Changes are due the same day.
7. After approval, set when it goes live and record the delivery against the scope.
- A client only sees a creative after it is released. An approval always comes from the client.

## schedule · Schedule & delays
for: agency · pages: /agency/schedule

- Dates compares the internal date with the date the client has. Plan shows them as bars that can be tried out.
- A date the client can see moves only when they agree. Use "Ask the client for a new date" with a reason.
- Realistic finish is where the work will probably end, from how long this kind of work and this client really take. Why this date? shows the sum and every past item. Clients never see it.
- "If a brief is late" shows what moves when the brief comes later. Delays records time lost and whose side it was.

## team · Team
for: agency · pages: /agency/team

- This week's load compares booked hours with the hours each person has after time off.
- Day shows 9 to 1 and 2 to 6 for each person. Dashed pieces are suggestions from due dates. Use the suggested plan keeps them.
- Drag a piece to another time or person, or onto another piece to swap them, also between clients. Everyone with a part in that work is told.
- Assign work gives out open work. People plan their own day. A project manager plans for others on their clients.
- Add time off and choose who covers.

## clients · All Clients
for: agency · pages: /agency/clients

- Shows the health of each client, the contract, contacts, internal notes and past delays. Clients never see this.

## commercial · Commercial
for: agency · pages: /agency/commercial

- For project managers. Shows contracted and delivered work and prices for extra work.
- When a month reaches 80% of its scope, the project managers get one email.
- Revisions ahead shows hours that expected revisions may cost in the next three weeks, from how many rounds this client usually asks for.

## reporting · Prepare reports
for: agency · pages: /agency/reporting

- Write a report as a draft, choose its highlights and publish it to the client. Delays by side compares lost time per month.

## admin · Admin
for: agency · pages: /agency/admin

- Set up clients, working calendars and holidays, the monthly template and what people may do. An agency admin gives and removes access.

## journey-client-month · A month as a client
for: both · pages:

1. The agency asks for the brief. Fill it in under Briefs & Requests and submit it.
2. The agency accepts it and plans the work. Dates appear in Timeline and Calendar.
3. Creatives arrive in Approval Studio. Approve them or request changes.
4. Approved work goes live on the dates in Campaign Calendar.
5. At the end, Reports and the Social Media Report show how the month went.

## journey-agency-month · A month as the agency
for: agency · pages:

1. Request the brief in Brief intake, then review and accept it.
2. Create the project, assign the work and check the dates in Schedule.
3. Make each creative in Production: files, brand review, quality check, release.
4. Watch Today for answers and late work. Plan each day in Team.
5. Record deliveries, publish the reports and check Commercial for the scope.

## emails · Emails and notices
for: both · pages:

- Emails go out for approvals, prices, new dates, blockers, brief requests, invitations and reminders. Every one links to the page it is about.
- Agency staff get an email 6 hours and 2 hours before their client's work is due. Items due together share one email.
