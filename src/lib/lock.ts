// A named lock in the database, so only one worker does a job at a time (T3). It expires if a worker is killed.
import type { Sql } from "./db.ts";

export async function withLock<T>(
  sql: Sql, name: string, holdSeconds: number, cooldownSeconds: number, work: () => Promise<T>,
): Promise<T | null> {
  const [held] = await sql`
    INSERT INTO locks (name, held_until) VALUES (${name}, now() + ${holdSeconds}::int * interval '1 second')
    ON CONFLICT (name) DO UPDATE SET held_until = excluded.held_until WHERE locks.held_until < now()
    RETURNING 1`;
  if (!held) return null;
  try {
    return await work();
  } finally {
    await sql`
      UPDATE locks SET held_until = now() + ${cooldownSeconds}::int * interval '1 second' WHERE name = ${name}`;
  }
}
