import { connection } from "next/server";
import { aiKey, verifyAi } from "@/lib/ai";
import { db } from "@/lib/db";
import { gmailCredentials, verifyGmail } from "@/lib/gmail";

// This page is public, so Gmail and the AI are each asked at most once a minute per server.
const recent = new Map<string, { at: number; result: Promise<string> }>();

function status(part: string, check: () => Promise<void>) {
  let entry = recent.get(part);
  if (!entry || Date.now() - entry.at > 60_000) {
    entry = {
      at: Date.now(),
      result: check().then(() => "working", (error: Error) => {
        console.error(`health: ${part}`, error.message);
        return "not working";
      }),
    };
    recent.set(part, entry);
  }
  return entry.result;
}

// Says what works. Never returns a secret or an error message that could hold one.
export async function GET() {
  await connection(); // check at request time, not at build time
  const sql = db();
  const database = !sql
    ? "not set up: DATABASE_URL is missing"
    : await sql`SELECT 1 FROM outbox LIMIT 1`.then(() => "working", (error) => {
        console.error("health: database", error);
        return "not working";
      });
  const credentials = gmailCredentials();
  const key = aiKey();
  const [email, ai] = await Promise.all([
    credentials ? status("email", () => verifyGmail(credentials)) : "not set up: GMAIL_ADDRESS or GMAIL_APP_PASSWORD is missing",
    key ? status("ai", () => verifyAi(key)) : "not set up: RSVP_AI_KEY is missing",
  ]);
  const ok = [database, email, ai].every((part) => part === "working");
  return Response.json({ ok, database, email, ai },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
