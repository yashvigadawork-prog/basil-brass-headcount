# Basil & Brass headcount

Upload one event's guest list and get a headcount and dietary summary from guests' email replies.

Status: build step 3 of 9. The app checks a guest list, saves it as an event and shows a plain event page. Sending and reading email are not built yet.

| Call | Does |
|---|---|
| `POST /api/check` (form field `file`) | Validates a workbook. Creates nothing |
| `POST /api/upload` (`file`, optional `mode=correction` or `mode=new`) | Creates an event: 201, or 200 if that file already has a running one |
| `GET /api/runs/{token}` | The event and its guests |
| `GET /api/health` | Whether the database works. No secrets |

## Run it

Copy `.env.example` to `.env` and fill it in. `.env` is ignored by git.

```bash
npm install
npm run db:setup
npm run dev
```

## Test it

`npm test` needs no setup. `npm run test:db` uses the database in `.env`, and removes the rows it creates.

```bash
npm test
```

```bash
npm run test:db
```
