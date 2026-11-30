# Basil & Brass headcount

Upload one event's guest list and get a headcount and dietary summary from guests' email replies.

Status: build step 2 of 9. The app checks an uploaded guest list and shows a preview. Sending and reading email are not built yet.

`POST /api/check` with a form field `file` validates a workbook and sends nothing.

```bash
npm install
npm run dev
npm test
```
