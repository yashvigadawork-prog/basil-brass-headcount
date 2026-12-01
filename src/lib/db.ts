import { neon } from "@neondatabase/serverless";

export type Sql = ReturnType<typeof neon<false, false>>;

/** null when DATABASE_URL is not set (spec C1). */
export const db = (): Sql | null => (process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null);
