// W10: stops a run for good. Emails still waiting are removed, so nothing more goes out.
import type { Sql } from "./db.ts";

/** false when the run had already finished or stopped. */
export async function stopRun(sql: Sql, runId: string) {
  const [row] = await sql`
    WITH stopped AS (
      UPDATE runs SET stage = 'stopped'
      WHERE id = ${runId} AND stage IN ('sending', 'collecting', 'closing')
      RETURNING id
    ), cleared AS (
      DELETE FROM outbox o USING stopped WHERE o.run_id = stopped.id AND o.status = 'queued'
    )
    SELECT count(*)::int AS n FROM stopped`;
  return row.n === 1;
}
