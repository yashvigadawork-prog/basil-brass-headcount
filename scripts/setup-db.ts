// Creates the tables. Run once: npm run db:setup
import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing from .env");
const sql = neon(process.env.DATABASE_URL);
const statements = readFileSync(new URL("../src/lib/schema.sql", import.meta.url), "utf8")
  .replace(/^--.*$/gm, "")
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
for (const statement of statements) await sql.query(statement);
console.log(`Database ready: ${statements.length} statements applied.`);
