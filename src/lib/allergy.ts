// Spots allergies by plain word matching, so the host still sees one if the AI misreads or mislabels it.
// Used by the screen too, so it must stay free of server-only code.
const ALLERGY = /allerg|alerg|intoleran|anaphyla|epi-?pen|coeliac|celiac|एलर्जी|ऐलर्जी/i;

export const isAllergy = (text: string) => ALLERGY.test(text);

// Only plain "none" answers are ignored. Anything less certain is shown: a false alarm is the safer mistake.
const NONE = [
  /\b(no|nil|zero|without any|not any|no known)\s+(known\s+|food\s+|other\s+|dietary (requirements|restrictions|needs) (or|and)\s+)?allerg(y|ies|ic)\b/gi,
  /\ballerg(y|ies)\s*[:–-]\s*(none|nil|no)\b/gi,
  /\bnot allergic to anything\b/gi,
];
const MAX_SHOWN = 240;

/** The guest's own words around an allergy, or null when their reply mentions none. */
export function allergyWords(reply: string): string | null {
  const own = reply.split("\n").filter((line) => !/^\s*>/.test(line)).join(" ").replace(/\s+/g, " ").trim();
  const checked = NONE.reduce((text, none) => text.replace(none, (found) => " ".repeat(found.length)), own);
  const at = checked.search(ALLERGY);
  return at < 0 ? null : excerpt(own, at);
}

export function excerpt(text: string, around = 0) {
  const words = text.replace(/\s+/g, " ").trim();
  if (words.length <= MAX_SHOWN) return words;
  const start = Math.max(0, Math.min(around - 60, words.length - MAX_SHOWN));
  return `${start > 0 ? "…" : ""}${words.slice(start, start + MAX_SHOWN)}${start + MAX_SHOWN < words.length ? "…" : ""}`;
}
