// T2, spec 6.2: the timer asks every minute, and must not keep waking the database when nothing is running.
import { cacheLife, cacheTag, revalidateTag } from "next/cache";
import { activeRuns } from "./close.ts";
import { db } from "./db.ts";

const TAG = "active-events";

/** Kept in a cache shared by all servers. Refreshed hourly, and thrown away by forgetActive(). */
export async function anyEventActive() {
  "use cache: remote";
  cacheTag(TAG);
  cacheLife({ stale: 30, revalidate: 3600, expire: 7200 });
  const sql = db();
  return sql ? (await activeRuns(sql)).length > 0 : false;
}

export const forgetActive = () => revalidateTag(TAG, { expire: 0 });
