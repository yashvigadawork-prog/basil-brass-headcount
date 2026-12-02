// Spots allergies by plain word matching, so the host still sees one if the AI misreads or mislabels it.
// Used by the screen too, so it must stay free of server-only code.
const ALLERGY = /allerg|alerg|intoleran|anaphyla|epi[\s-]?pen|coeliac|celiac|एलर्जी|ऐलर्जी/i;
const KEY_WORDS = ["allergy", "allergic", "allergies", "allergen", "intolerant", "intolerance", "anaphylaxis",
  "anaphylactic", "coeliac", "celiac", "epipen"];

/** Edit distance counting a swapped pair of letters as one slip: "allegry" is one away from "allergy". */
function slips(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Where in the text a misspelled allergy word starts, or -1. Words of 6 letters or more may be two slips off. */
function misspelled(text: string) {
  for (const found of text.toLowerCase().matchAll(/\p{L}{5,}/gu)) {
    const word = found[0];
    if (KEY_WORDS.some((right) => slips(word, right) <= (word.length >= 6 ? 2 : 1))) return found.index!;
  }
  return -1;
}

/** Where in the text an allergy is mentioned, spelled right or wrong. -1 when it is not. */
export function findAllergy(text: string) {
  const exact = text.search(ALLERGY);
  return exact >= 0 ? exact : misspelled(text);
}

export const isAllergy = (text: string) => findAllergy(text) >= 0;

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
  const at = findAllergy(checked);
  return at < 0 ? null : excerpt(own, at);
}

export function excerpt(text: string, around = 0) {
  const words = text.replace(/\s+/g, " ").trim();
  if (words.length <= MAX_SHOWN) return words;
  const start = Math.max(0, Math.min(around - 60, words.length - MAX_SHOWN));
  return `${start > 0 ? "…" : ""}${words.slice(start, start + MAX_SHOWN)}${start + MAX_SHOWN < words.length ? "…" : ""}`;
}
