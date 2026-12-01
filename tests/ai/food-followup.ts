// Replies to the thank-you's food question, read by the real AI: npm run test:ai:food. No database, no email.
// Expected results were written before the first run.
import { aiKey, geminiReader } from "../../src/lib/ai.ts";
import { decide, NOBODY, type GuestState } from "../../src/lib/decide.ts";
import { lastAsked } from "../../src/lib/read-pending.ts";

const read = geminiReader(aiKey()!);
const state = (extras: number, food: string[]): GuestState => ({
  ...NOBODY, answer: "yes", extras, firstYesAt: "2026-12-01T10:00:00.000Z",
  dietary: food.map((f) => ({ label: f.split(":")[0], people: Number(f.split(":")[1]), forUnconfirmed: false })),
});
/** [recorded extras, recorded food, reply, expected answer, expected extras, expected food] */
const CASES: [number, string[], string, string, number, string[]][] = [
  [1, ["Vegetarian:1"], "My wife is Jain", "yes", 1, ["Jain:1", "Vegetarian:1"]],
  [1, ["Vegetarian:1"], "We're both vegetarian", "yes", 1, ["Vegetarian:2"]],
  [1, ["Vegetarian:1"], "No restrictions for her", "yes", 1, ["Vegetarian:1"]],
  [1, [], "She is allergic to nuts", "yes", 1, ["Nut allergy:1"]],
  [2, ["Vegetarian:1"], "My son needs gluten-free food", "yes", 2, ["Gluten-free:1", "Vegetarian:1"]],
  [1, ["Vegetarian:1"], "Neither of us has any dietary requirements", "yes", 1, []],
  [1, ["Vegetarian:1"], "Meri wife Jain hai", "yes", 1, ["Jain:1", "Vegetarian:1"]],
  [1, [], "None, thanks", "yes", 1, []],
  [1, ["Vegetarian:1"], "Thanks!", "yes", 1, ["Vegetarian:1"]],
  [1, ["Vegetarian:1"], "Actually there will be 3 of us now", "yes", 2, ["Vegetarian:1"]],
  [1, ["Vegetarian:1"], "Sorry, we can't come after all", "no", 0, ["Vegetarian:1"]],
];

let right = 0;
let total = 0;
for (let round = 0; round < 2; round++) {
  for (const [extras, food, reply, answer, wantExtras, wantFood] of CASES) {
    const before = state(extras, food);
    const reading = await read(reply, lastAsked([{ kind: "E1" }, { kind: "E11" }], before));
    const after = decide(before, reading, "2026-12-01T10:05:00.000Z", false).state;
    const got = after.dietary.map((d) => `${d.label}:${d.people}`).sort();
    // Someone who is not coming has no food to count, so their list does not matter.
    const ok = after.answer === answer && after.extras === wantExtras &&
      (answer === "no" || got.join().toLowerCase() === [...wantFood].sort().join().toLowerCase()) &&
      // A bare thank-you must not look like news, or it would be confirmed by email.
      (reply !== "Thanks!" || reading.dietary.status === "not_mentioned");
    total++;
    if (ok) right++;
    else console.log(`✖ round ${round + 1} "${reply}" -> ${after.answer}, extras ${after.extras}, food [${got.join(", ")}]`);
  }
}
console.log(`food follow-ups: ${right}/${total}`);
process.exitCode = right === total ? 0 : 1;
