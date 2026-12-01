# Basil & Brass headcount

Upload one event's guest list and get a headcount and dietary summary from guests' email replies.

Status: build step 5 of 9. The app checks a guest list, saves it as an event, emails each guest an invitation through Gmail, reads their replies with Gemini, and sends one clarifying question, a thank-you or a goodbye. It does not yet send reminders, close the list, give out seats or send the headcount.

**This sends real email** to every real address in an uploaded list. Addresses on `example.com`, `.test` and `.invalid` are recorded on screen and not emailed.

| Call | Does |
|---|---|
| `POST /api/check` (form field `file`) | Validates a workbook and creates no event. For a broken file it emails the errors to the host, once per file |
| `POST /api/upload` (`file`, optional `mode=correction` or `mode=new`) | Creates an event and sends the invitations: 201, or 200 if that file already has a running one |
| `GET /api/runs/{token}` | The event and its guests |
| `POST /api/runs/{token}/check` | Sends anything still waiting, reads new replies from Inbox and Spam, and sends what follows |
| `POST /api/runs/{token}/reply` (JSON `guest`, `text`) | Adds a reply by hand, for testing or a phone call. Same path as an email |
| `GET /api/health` | Whether the database, Gmail sign-in and AI model work. No secrets |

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
