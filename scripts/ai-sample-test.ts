// Scores the real AI on the 40 samples: npm run test:ai. Add "unseen" for the extra check: npm run test:ai -- unseen
// Uses the key in .env and costs a few cents at most.
import { aiKey, aiModels, geminiReader } from "../src/lib/ai.ts";
import type { Reading } from "../src/lib/reading.ts";
import { INVITE, SAMPLES, type Sample } from "../tests/ai/samples.ts";
import { UNSEEN } from "../tests/ai/unseen.ts";

const samples = process.argv[2] === "unseen" ? UNSEEN : SAMPLES;

const key = aiKey();
if (!key) throw new Error("RSVP_AI_KEY is missing from .env");
const read = geminiReader(key);

function wrong(s: Sample, r: Reading) {
  const problems: string[] = [];
  if (r.auto_reply !== (s.autoReply ?? false)) problems.push(`auto_reply=${r.auto_reply}`);
  if (s.autoReply) return problems; // nothing else is used for an automatic message
  if (!s.attendance.includes(r.attendance)) problems.push(`attendance=${r.attendance}`);
  if (r.opt_out !== (s.optOut ?? false)) problems.push(`opt_out=${r.opt_out}`);
  if (s.extras) {
    const e = r.extra_guests;
    const got = e.status === "not_mentioned" ? [0, false] : [e.confirmed, e.unconfirmed || e.status === "unclear"];
    if (got[0] !== s.extras[0] || got[1] !== s.extras[1]) problems.push(`extras=${JSON.stringify(got)}`);
  }
  const food = r.dietary.items.map((i) => `${i.label.toLowerCase()}:${i.people}${i.for_unconfirmed ? "*" : ""}`).sort();
  if (food.join() !== (s.food ?? []).map((f) => f.toLowerCase()).sort().join()) problems.push(`food=[${food.join(", ")}]`);
  if (s.wantsNote && !r.note_for_host) problems.push("no note for the host");
  return problems;
}

let right = 0;
let mustWrong = 0;
const started = Date.now();
for (const sample of samples) {
  const problems = wrong(sample, await read(sample.reply, sample.asked ?? INVITE));
  if (problems.length === 0) right++;
  else {
    if (sample.must) mustWrong++;
    console.log(`✖ ${sample.id}${sample.must ? " (must pass)" : ""} "${sample.reply}" -> ${problems.join("; ")}`);
  }
}
const must = samples.filter((s) => s.must).length;
const score = right / samples.length;
console.log(`model: ${aiModels()[0]}`);
console.log(`overall: ${right}/${samples.length} (${(score * 100).toFixed(1)}%)`);
console.log(`clear yes, no and opt-out: ${must - mustWrong}/${must}`);
console.log(`average time: ${Math.round((Date.now() - started) / samples.length)} ms`);
const pass = score >= 0.9 && mustWrong === 0;
console.log(pass ? "PASS" : "FAIL: needs every clear answer right and 90% overall");
process.exitCode = pass ? 0 : 1;
