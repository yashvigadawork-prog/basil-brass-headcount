import { connection } from "next/server";
import { db } from "@/lib/db";

// Says what works. Never returns a secret or an error message that could hold one.
export async function GET() {
  await connection(); // check at request time, not at build time
  const sql = db();
  const database = !sql
    ? "not set up: DATABASE_URL is missing"
    : await sql`SELECT 1 FROM runs LIMIT 1`.then(() => "working", (error) => {
        console.error("health: database", error);
        return "not working";
      });
  const ok = database === "working";
  return Response.json({ ok, database, email: "not built yet", ai: "not built yet" },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
