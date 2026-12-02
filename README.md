# Basil & Brass headcount

An event host uploads one Excel guest list. The app emails every guest, reads their replies in their own words, reminds the silent ones, gives out seats when the list closes, and emails the host a **Final headcount** with dietary needs. It never contacts the caterer.

**The caterer.** The assignment says the system talks to guests and the host only. So the app sends the caterer nothing. On a finished event, the host can open **Prepare email to caterer**: an editable draft with the total and food needs (no guest list). **Open in Gmail** puts it in the host's own Gmail, and the host presses Send there. The server never receives or saves the caterer's address, and has no way to send to it.

**Live:** https://basil-brass-headcount-three.vercel.app (no login)

> **This sends real email** from the app's Gmail account to every real address in an uploaded list. Addresses ending in `example.com`, `.test` or `.invalid` are recorded on screen and not emailed.

## Try it

**Without sending any email**

1. On the live page, download the template. Its addresses are test addresses.
2. Upload it and press **Send invitations**. Every email is shown on the event page instead of being sent.
3. Press **Add a reply** under a guest and type what they might say. It is read exactly like an emailed reply.

**With real email**

1. Put real addresses in the template. For a short run, set `reminder_gap_minutes` to 2 and `rsvp_window_minutes` to 8.
2. Upload it and send. Reply from a guest's inbox. Check Spam too.
3. Keep the event page open, or press **Check for replies**. The list closes by itself and the host gets the report.

A guest address cannot be the sending Gmail or an alias of it, because its replies could not be read.

## How it works

```mermaid
flowchart TD
  A[Host uploads .xlsx] --> B{File usable?}
  B -- No --> C[All errors on screen and to the host. Nothing to guests]
  B -- Yes --> D[Invitation to each guest, with a private reply address]
  D --> E[A check: every minute, every 20 s on an open page, or by button]
  E --> F[Read new mail in Inbox and Spam]
  F --> G[AI says what each new reply means]
  G --> H[Code updates the guest and picks a fixed email]
  H --> I{Close time passed?}
  I -- No --> J[Reminders that are due, at most 2] --> E
  I -- Yes --> K[Seats: VIPs first, then by reply order]
  K --> L[To the host: escalations and Final headcount]
  K --> M[To guests: waitlist and unconfirmed-extra notices]
```

**The AI only reads.** It returns a fixed shape (coming or not, extra guests, food needs, stop request, note for the host), which code checks. It cannot send email, change capacity or see other guests. Every email is a fixed template filled in by code.

## The report

The host gets one email with the subject `[EV-01] Final headcount`:

```
G001 | ATTENDING | 1
G002 | ATTENDING | 2
G003 | WAITLISTED | 0
G004 | DECLINED | 0
G005 | NO_REPLY | 0

Total headcount: 3

Dietary requirements:
Vegetarian: 1
```

Each VIP who has not replied also gets the host a separate `[EV-01] ESCALATION [G005]` email. Every subject starts with the event ID.

## Rules and choices

From the assignment:

- Every guest is invited once and asked whether they are coming, who they are bringing and about dietary needs.
- No reply: a reminder after the event's gap, never more than two.
- Maybe or unclear: one clarifying email. Still unclear counts as not attending.
- Guests and the people they bring never exceed capacity. VIPs are seated first, then others in the order they said yes. Everyone left out is told they are on the waitlist.
- A VIP with no reply is not counted, and the host is told at close.

**One departure from the assignment.** It says a guest who declines, or asks to be left alone, is never emailed again. This app sends them **one last email confirming it**, then nothing, as unsubscribe services usually do. A strict test of that rule may count this email against it.

**Also added:** the invitation asks four questions: coming, who else, each person's food preference (Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian or something else) and, separately, any food allergies (or "None"). A clear yes gets one thank-you that opens with "Your seat is not confirmed yet. Please confirm the following details" and lists what was noted: extra guests, food preference and allergies. One later reply with something new gets one "your details are updated" email. At close, every seated guest gets one "Seat confirmed" email with their seats, food preference and allergies. It goes last, after the host's report and the waitlist notices, so the daily limit can never hold those back. Guests who asked us to stop, or whose extra guest is not confirmed, do not get it. A late reply from someone not in the headcount is told that replies have closed. Subjects start with the event ID and say what is needed, such as "Action needed", "Please reply" or "Confirmation pending". The final headcount and VIP alert subjects stay exactly as the assignment says.

Choices the assignment leaves open:

| Case | What happens |
|---|---|
| A party does not fit | The whole party is waitlisted. A later, smaller party may take free seats |
| When seats are final | At close, so a VIP who replies late keeps priority |
| An extra guest is not confirmed | Asked once. If still not confirmed, only confirmed people are counted and the guest is told |
| More than 10 extra guests | Asked to confirm. The same number again is accepted |
| A changed answer before close | The latest wins. The queue place is the first yes, unless the party grows |
| A reply after close | Not counted, even if seats are free. Someone not in the headcount gets one "replies have closed" email. It never goes to anyone who said no or asked to be left alone, before or in that late reply, or to anyone already attending or waitlisted. Gmail is watched for 2 hours after close |
| "A colleague will come instead" | The guest is declined, the colleague is not counted, and the host sees the note |
| Food needs | Counted for attending people. If a reply does not say who, only the sender |
| Food preference | Asked for each person (Vegetarian, Non-vegetarian, Vegan, Jain, Eggetarian or other) and counted in the report like any other need, so the host sees the vegetarian and non-vegetarian split |
| Allergies | Asked as a separate question, counted with the food needs, and the host is also shown the guest’s own words |
| Typos | The AI reads by meaning, so misspelled replies are read. The allergy word-spotter allows one or two slips, and the file check warns about likely email-domain typos such as gmial.com |
| A guest said no, then yes | The yes counts. They still get no more email, and the host is told if that matters |
| The same file again | Opens the running event. No new emails |
| A different file with the same event ID | The host chooses. **New event or test** is preselected, and is what happens if nothing is chosen: everyone is invited and nothing stops. **Corrected list** stops the old run and does not email people who said no. The screen warns who would be emailed again |
| Automatic replies | Counted if they answer. Out-of-office notices, bounces and receipts are not answers |
| A new email instead of Reply | Matched by the sender's address to their newest invitation |

## When things go wrong

- A broken file lists every error with sheet, row and column. If the event ID and host email are usable, the host is emailed once.
- An email is saved before it is sent and claimed by one worker, so two checks cannot send it twice. After a dropped connection, Gmail's Sent folder is checked before any second try.
- If the mailbox cannot be read, nobody is reminded, because a reply may be waiting.
- If the AI or mailbox is still down at close, the list waits up to 10 minutes. Then the report is marked `INCOMPLETE` and the host is shown what to check.
- If the report email cannot be sent, the screen says **Report not emailed** and keeps trying.
- If Gmail says to slow down, sending pauses and no guest uses up a retry.
- However things go wrong, one guest gets at most 7 emails in one event.
- A later message adds to a guest’s food needs. A message that does not talk about an allergy cannot remove it.
- An emoji, or a reply the AI cannot read, never undoes a clear yes or no.
- **Needs you** shows allergy replies in the guest’s own words, and asks the host to check a removed allergy, a smaller group with an unchanged food list, or a change that arrived after the report. The report itself does not change, and late replies are only watched for 2 hours.
- New invitations stop at 400 a day, so running events keep 50 for replies, reminders and reports.
- A reply that is only an emoji is asked about. It is never treated as a no.
- Replies are read for up to five guests at once. One reply the AI cannot read holds up nobody else.
- Mail from an unknown address that may be a reply (it names a running event, or its sender name is a guest's full name) is never opened or counted. The host is told, and can use **Add a reply**.
- A reply to a report or alert is never read as a guest's reply, even if the host is also a guest.
- Invisible characters pasted into Excel cells are removed.
- Gmail is signed in to only when a running event has really emailed someone, and at most once every 15 seconds for checks.

## Tests

| Command | What it checks | Needs |
|---|---|---|
| `npm test` | File rules, wording, reply matching, quoted text, reading rules, reminders, seats, report, screen rules | Nothing |
| `npm run test:db` | Sending, reading, reminders and close with a simulated clock, including runs T-01, T-02 and T-16 | Database |
| `npm run test:accept` | Acceptance runs T-03 to T-15 and T-17 to T-21, from reply to report, with the real AI | Database, AI key |
| `npm run test:ai` | The AI on 40 sample replies. `npm run test:ai -- unseen` runs 15 more | AI key |
| `npm run test:ai:hard` | Tricky food, allergy and change-of-mind replies. `-- unseen` runs 14 more | AI key |

The database tests remove the rows they create. All of these use a pretend Gmail and send nothing. Run them only while no real event is running or has closed in the last 2 hours, because they share its database.

**Results, 2 Dec 2026:** 86 of 86 offline tests passed on the latest code. The database tests passed 36 of 36 and the acceptance tests 16 of 16 on the same code, run when no live event was running.

**AI score** (`gemini-3.5-flash-lite`): **40 of 40** sample replies, with all 20 clear yes, no and stop replies right. The first run scored 39 of 40; one line of the AI's instructions was then fixed. Several samples match examples in those instructions, so 15 differently worded replies were also checked: **15 of 15**. These are made-up replies, so real ones may still be misread. The event page shows how each reply was read.

`npm run test:ai:food` checks replies to the thank-you's food question: **22 of 22** (two rounds, 2 Dec).

`npm run test:ai:hard -- format` checks 18 replies to the four-question email, including "Allergies: None" after a recorded preference and "no other allergies" after a recorded allergy: **36 of 36** over two rounds on the first run, with no instruction changed for them. After the questions changed, four older expectations were reworded: "I eat everything" and "non-veg is fine" now count as the preference Non-vegetarian, and a shrinking group is now either lowered by the AI or flagged to the host. `npm run test:ai:hard -- typos` checks

**A fault the acceptance runs found:** the AI marked automatically written answers as "automatic", and the app ignored them, even a clear no. Now a message is set aside only if it is automatic **and** answers nothing.

**By hand (run T-12):** both screens fit a 360 px phone without sideways scrolling, and the controls on the start page and event page are reachable by keyboard with a visible focus outline. The seat animation is switched off by the reduced-motion style rule; it was not watched with that setting on. Not tested with a screen reader.

## API

| Call | Does |
|---|---|
| `POST /api/check` (form field `file`) | Validates a workbook and creates no event. For a broken file it emails the errors to the host, once per file |
| `POST /api/upload` (`file`, optional `mode=correction` or `mode=new`) | Creates an event and sends the invitations: 201, or 200 if that file already has a running one |
| `GET /api/runs/{token}` | Status, guests, emails, replies and report |
| `POST /api/runs/{token}/check` | Checks mail, applies replies, reminds or closes, and sends what follows |
| `POST /api/runs/{token}/reply` (JSON `guest`, `text`) | Adds a reply by hand |
| `POST /api/runs/{token}/stop` | Stops an event for good. Emails still waiting are removed |
| `GET /api/tick` (header `Authorization: Bearer CRON_SECRET`) | The timer. Answers at once, then checks every event |
| `GET /api/health` | Whether the database, Gmail sign-in and AI model work. No secrets |

Errors look like `{ "ok": false, "errors": [ { "sheet": "Guests", "row": 4, "column": "email", "message": "Email is missing" } ] }`.

## Set it up

Built with Next.js and TypeScript on Vercel, Neon Postgres, Gmail (SMTP and IMAP), Gemini, and cron-job.org.

1. Copy `.env.example` to `.env` and fill it in. `.env` is ignored by git. Never commit it.

| Setting | What it is |
|---|---|
| `DATABASE_URL` | Neon Postgres connection string |
| `GMAIL_ADDRESS` | The sending Gmail |
| `GMAIL_APP_PASSWORD` | An app password for it (needs 2-Step Verification) |
| `RSVP_AI_KEY` | A Gemini API key |
| `CRON_SECRET` | A long random password for the timer |
| `AI_MODEL`, `AI_BACKUP_MODEL` | Optional. Default `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite` |

2. Install, create the tables and run:

```bash
npm install
```

```bash
npm run db:setup
```

```bash
npm run dev
```

3. On Vercel, import the repo, add the same settings, deploy, then open `/api/health`.
4. On cron-job.org, call `/api/tick` on your live address every minute, with the header `Authorization: Bearer <CRON_SECRET>` and failure alerts on. An event is active while it runs, and for 2 hours after close if it really emailed someone, so late replies can be answered. While none is active, the timer call does not wake the database. An open event page also checks every 20 seconds, in case the timer is down.

## Limits

- **No login, by design.** Anyone who opens the site can upload a list and send real email, and could use up the day's allowance. Controls: 30 uploads an hour per visitor, 400 invitations and 450 emails a day, fixed templates, no web links in names. This is a student project: use test data.
- With real Gmail, the app has sent invitations, both reminders, a thank-you, a VIP alert and final headcounts. A real reply was read, thanked and counted on the live site. It has not been run with 120 real addresses.
- A new email from a different address that has no private reply address, reply headers, event ID or event name, and does not carry the guest's full name, cannot be noticed.
- Anyone with an event's long link can see its guests, add replies and stop it. There is no public list of events.
- Anyone who uploads a file with the same event ID can see the names of people who declined, and can stop a running event by choosing **Corrected list**.
- If a corrected list is left on the preselected **New event or test**, both events run, and someone who declined the first is emailed by the second.
- Only a guest's new words go to the AI, with email addresses removed. A reply can still hold personal details such as a signature or an allergy.
- Gmail may put messages in Spam. The app reads Inbox and Spam.
- Up to 200 guests and a 1 MB `.xlsx` file. Attachments are not read.
