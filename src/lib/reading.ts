// What the AI says about one reply (build spec 3.3, "AI contract"). Code checks the shape; code decides.
export type Attendance = "yes" | "no" | "unclear" | "not_mentioned";
export type DietaryItem = { label: string; people: number; for_unconfirmed: boolean };
export type Reading = {
  auto_reply: boolean;
  attendance: Attendance;
  extra_guests: { status: "stated" | "unclear" | "not_mentioned"; confirmed: number; unconfirmed: boolean };
  /** `trimmed`: some food wording was too long, or there were too many items, to keep in full. */
  dietary: { status: "stated" | "none" | "not_mentioned"; items: DietaryItem[]; trimmed?: boolean };
  opt_out: boolean;
  note_for_host: string;
};

/**
 * M6 and M6a: set aside only when it is automatic AND answers nothing. The AI also marks real answers
 * written by software as automatic, so that mark alone must never discard one.
 */
export const isNonAnswer = (r: Reading) =>
  r.auto_reply && r.attendance === "not_mentioned" && r.extra_guests.status !== "stated" &&
  r.dietary.status === "not_mentioned" && !r.opt_out;

/** S8: what a reply counts as when the AI twice answers in the wrong shape, or when it is only an emoji. */
export const UNREADABLE: Reading = {
  auto_reply: false, attendance: "unclear",
  extra_guests: { status: "not_mentioned", confirmed: 0, unconfirmed: false },
  dietary: { status: "not_mentioned", items: [] }, opt_out: false, note_for_host: "",
};

const MAX_FOOD_ITEMS = 20;
const MAX_LABEL = 80;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): v is T => allowed.includes(v as T);
const count = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= 10_000;
const short = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);

/** null when the answer is not exactly the shape asked for. */
export function parseReading(value: unknown): Reading | null {
  if (!isObject(value)) return null;
  const { auto_reply, attendance, extra_guests: extra, dietary, opt_out, note_for_host } = value;
  if (typeof auto_reply !== "boolean" || typeof opt_out !== "boolean" || typeof note_for_host !== "string") return null;
  if (!oneOf(attendance, ["yes", "no", "unclear", "not_mentioned"] as const)) return null;
  if (!isObject(extra) || !oneOf(extra.status, ["stated", "unclear", "not_mentioned"] as const)) return null;
  if (!count(extra.confirmed, 0) || typeof extra.unconfirmed !== "boolean") return null;
  if (!isObject(dietary) || !oneOf(dietary.status, ["stated", "none", "not_mentioned"] as const)) return null;
  if (!Array.isArray(dietary.items)) return null;
  // A long list is cut, never rejected: rejecting it would throw away the yes or no as well.
  let trimmed = dietary.items.length > MAX_FOOD_ITEMS;
  const items: DietaryItem[] = [];
  for (const item of dietary.items.slice(0, MAX_FOOD_ITEMS)) {
    if (!isObject(item) || typeof item.label !== "string" || !short(item.label, 40)) return null;
    if (!count(item.people, 1) || typeof item.for_unconfirmed !== "boolean") return null;
    let label = short(item.label, 10_000);
    if (label.length > MAX_LABEL) {
      label = `${label.slice(0, MAX_LABEL - 1)}…`;
      trimmed = true;
    }
    items.push({ label, people: item.people, for_unconfirmed: item.for_unconfirmed });
  }
  return {
    auto_reply, attendance, opt_out,
    extra_guests: { status: extra.status, confirmed: extra.confirmed, unconfirmed: extra.unconfirmed },
    dietary: {
      status: dietary.status, items: dietary.status === "stated" ? items : [],
      ...(dietary.status === "stated" && trimmed ? { trimmed } : {}),
    },
    note_for_host: short(note_for_host, 300),
  };
}
