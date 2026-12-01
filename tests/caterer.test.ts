// The caterer draft. The app only writes it; the host sends it from their own mail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { catererDraft, gmailComposeUrl, isOneAddress, mailAppUrl } from "../src/lib/caterer.ts";

const report = "G001 | ATTENDING | 2\nG002 | WAITLISTED | 0\n\nTotal headcount: 2\n\nDietary requirements:\nVegetarian: 1\n\nINCOMPLETE: the mailbox could not be read. Check before forwarding.";

test("the draft has the totals and food needs, and no guest list or host note", () => {
  const draft = catererDraft("EV-01", "Annual Client Dinner", report);
  assert.equal(draft.subject, "[EV-01] Headcount for Annual Client Dinner");
  assert.match(draft.body, /Total headcount: 2\n\nDietary requirements:\nVegetarian: 1\n\nPlease let us know/);
  assert.doesNotMatch(draft.body, /G00|ATTENDING|INCOMPLETE/);
});

test("only one plain address is accepted", () => {
  assert.equal(isOneAddress(" chef@kitchen.in "), true);
  for (const bad of ["", "chef", "a@b.com, c@d.com", "a@b.com;c@d.com", "Chef <a@b.com>", "a@b"]) {
    assert.equal(isOneAddress(bad), false, bad);
  }
});

test("the links carry the address, subject and edited message safely", () => {
  const draft = { subject: "A & B", body: "Line 1\nTotal: 2 & more #1" };
  const url = new URL(gmailComposeUrl(" chef+x@kitchen.in ", draft));
  assert.equal(url.origin, "https://mail.google.com");
  assert.deepEqual([url.searchParams.get("to"), url.searchParams.get("su"), url.searchParams.get("body")],
    ["chef+x@kitchen.in", draft.subject, draft.body]);
  assert.match(mailAppUrl("chef@kitchen.in", draft), /^mailto:chef@kitchen\.in\?subject=A%20%26%20B&body=Line%201%0D%0A/);
});

test("nothing on the server knows about the caterer, so the app cannot send to one", () => {
  const server = readdirSync(new URL("../src", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((f) => f.startsWith("app/api/") || (f.startsWith("lib/") && f !== "lib/caterer.ts"))
    .filter((f) => f.endsWith(".ts"));
  assert.ok(server.length > 10);
  for (const file of server) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /from "[^"]*caterer/, file);
  }
});
