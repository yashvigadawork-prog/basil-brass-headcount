// Runs against the real database: npm run test:db. Creates its own rows and removes only those.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import type { Sql } from "../../src/lib/db.ts";
import { createRun, findPrevious, getRun, takeUploadSlot, UPLOADS_PER_HOUR } from "../../src/lib/runs.ts";

const sql: Sql = neon(process.env.DATABASE_URL!);
const tag = `t-${randomBytes(4).toString("hex")}`;
const event = { id: tag, name: "Test dinner", capacity: 3, hostEmail: "host@example.com", reminderGap: 2, window: 8 };
const guest = (row: number, id: string, email: string) => ({ row, id, name: `Guest ${id}`, email, vip: id === "G001" });
const guests = [guest(2, "G001", "a@example.com"), guest(3, "G002", "b@example.com")];
const visitor = `visitor-${tag}`;

after(async () => {
  await sql`UPDATE runs SET replaced_by = NULL WHERE event_id = ${tag}`;
  await sql`DELETE FROM runs WHERE event_id = ${tag}`;
  await sql`DELETE FROM upload_log WHERE visitor = encode(sha256(convert_to(${visitor}, 'UTF8')), 'hex')`;
});

const count = async () => (await sql`SELECT count(*)::int AS n FROM runs WHERE event_id = ${tag}`)[0].n;

test("one file makes one run, even when sent twice at once (W4)", async () => {
  const input = { event, guests, print: `${tag}-a` };
  const [one, two] = await Promise.all([createRun(sql, input), createRun(sql, input)]);
  assert.equal(one.token, two.token);
  assert.deepEqual([one.existing, two.existing].sort(), [false, true]);
  assert.equal(await count(), 1);
  const run = await getRun(sql, one.token);
  assert.equal(run?.stage, "sending");
  assert.equal(run?.startedAt, null);
  assert.deepEqual(run?.guests.map((g) => [g.id, g.vip, g.heldBack]), [["G001", true, false], ["G002", false, false]]);
});

test("a corrected list stops the old run and holds back people who said no (3.7)", async () => {
  const [old] = await sql`SELECT id, token FROM runs WHERE event_id = ${tag} AND stage = 'sending'`;
  await sql`UPDATE guests SET answer = 'no' WHERE run_id = ${old.id} AND guest_id = 'G002'`;
  const previous = await findPrevious(sql, tag.toUpperCase(), guests, `${tag}-b`);
  assert.deepEqual(previous, { kind: "same-id", active: true, saidNo: ["G002 Guest G002"] });

  const next = await createRun(sql, { event, guests, print: `${tag}-b`, mode: "correction" });
  const stopped = await getRun(sql, old.token);
  assert.equal(stopped?.stage, "stopped");
  assert.equal(stopped?.replacedBy, next.token);
  assert.deepEqual((await getRun(sql, next.token))?.guests.map((g) => g.heldBack), [false, true]);
});

test("new event or test invites everyone and leaves the old run going (3.7)", async () => {
  const before = (await sql`SELECT token FROM runs WHERE event_id = ${tag} AND stage = 'sending'`)[0].token;
  const next = await createRun(sql, { event, guests, print: `${tag}-c`, mode: "new" });
  assert.equal((await getRun(sql, before))?.stage, "sending");
  assert.deepEqual((await getRun(sql, next.token))?.guests.map((g) => g.heldBack), [false, false]);
});

test("asks only when it matters (W17)", async () => {
  await sql`UPDATE runs SET stage = 'done' WHERE event_id = ${tag} AND stage = 'sending'`;
  assert.equal(await findPrevious(sql, tag, [guest(2, "G009", "z@example.com")], `${tag}-d`), null);
  const finished = await findPrevious(sql, tag, guests, `${tag}-d`);
  assert.equal(finished?.kind === "same-id" && finished.active, false);
});

test("unknown link finds nothing (W6)", async () => {
  assert.equal(await getRun(sql, "no-such-token"), null);
});

test("upload limit per visitor (W11)", async () => {
  for (let i = 0; i < UPLOADS_PER_HOUR; i++) assert.equal((await takeUploadSlot(sql, visitor)).ok, true);
  const refused = await takeUploadSlot(sql, visitor);
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.retryMinutes >= 59 && refused.retryMinutes <= 60);
});

test("without a choice, a second list with a running event's ID stops nothing", async () => {
  const own = { ...event, id: `${tag}-nochoice` };
  try {
    const first = await createRun(sql, { event: own, guests, print: `${tag}-n1` });
    const second = await createRun(sql, { event: own, guests, print: `${tag}-n2` });
    assert.equal((await getRun(sql, first.token))?.stage, "sending");
    assert.equal((await getRun(sql, second.token))?.otherRunActive, true);
    assert.deepEqual((await getRun(sql, second.token))?.guests.map((g) => g.heldBack), [false, false]);
  } finally {
    await sql`DELETE FROM runs WHERE event_id = ${own.id}`;
  }
});
