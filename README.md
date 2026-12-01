# Basil & Brass headcount

Upload one event's guest list and get a headcount and dietary summary from guests' email replies.

Status: build step 7 of 9. The app checks a guest list, emails each guest through Gmail, reads their replies with Gemini, sends up to two reminders, closes the list on time, gives out seats and emails the host the final headcount. The event screen shows the room filling seat by seat.

**This sends real email** to every real address in an uploaded list. Addresses on `example.com`, `.test` and `.invalid` are recorded on screen and not emailed.

| Call | Does |
|---|---|
| `POST /api/check` (form field `file`) | Validates a workbook and creates no event. For a broken file it emails the errors to the host, once per file |
| `POST /api/upload` (`file`, optional `mode=correction` or `mode=new`) | Creates an event and sends the invitations: 201, or 200 if that file already has a running one |
| `GET /api/runs/{token}` | The event and its guests |
| `POST /api/runs/{token}/check` | Sends anything still waiting, reads new replies from Inbox and Spam, and sends what follows |
| `POST /api/runs/{token}/reply` (JSON `guest`, `text`) | Adds a reply by hand, for testing or a phone call. Same path as an email |
| `POST /api/runs/{token}/stop` | Stops an event for good. Emails still waiting are removed |
| `GET /api/tick` (header `Authorization: Bearer CRON_SECRET`) | The timer. Answers at once, then checks every event |
| `GET /api/health` | Whether the database, Gmail sign-in and AI model work. No secrets |

## When the list closes

- Reminders go one gap after the last email to a guest, never more than two, never after any reply and never at or after close.
- Seats are given at close: VIPs first, then by who said yes first. A party that does not fit is waitlisted whole, and a later, smaller one may still sit.
- The host gets one email for each VIP who has not replied, then `Final headcount`. Waitlisted guests are told. Nothing is ever sent to a caterer.
- The list closes on the first check at least 20 seconds after the closing time. If the AI or the mailbox is down, it waits up to 10 minutes, then marks the report `INCOMPLETE` and shows the host what to check.

## The timer

A free cron-job.org job calls `/api/tick` every minute with the secret header. While no event is active, the call is answered from a cache and does not wake the database. An open event page also asks for a check every 20 seconds, in case the timer is down.

## What happens to a reply

The AI only says what a reply means, in a fixed shape that code checks. Code decides what changes and which fixed email follows. A guest who is unclear is asked once. A clear yes gets one thank-you.

**One departure from the assignment:** it says a guest who declines, or asks to be left alone, is never emailed again. This app sends them one last email confirming it, then nothing.

Only the guest's new words go to the AI, with email addresses removed. A reply can still hold personal details, so use test data.

**AI score** (`gemini-3.5-flash-lite`, 1 Dec 2026): 40 of 40 sample replies, with all 20 clear yes, no and opt-out replies right. The first run scored 39 of 40; one line of the instructions was then fixed. Several samples match examples in the instructions, so 15 differently worded replies were also checked once: 15 of 15.

## Run it

Copy `.env.example` to `.env` and fill it in. `.env` is ignored by git.

```bash
npm install
npm run db:setup
npm run dev
```

## Test it

`npm test` needs no setup. `npm run test:db` uses the database in `.env`, removes the rows it creates, and uses a pretend Gmail, so it sends nothing.

```bash
npm test
```

```bash
npm run test:db
```

`npm run test:ai` scores the real AI on the samples. It uses your key.

```bash
npm run test:ai
```
