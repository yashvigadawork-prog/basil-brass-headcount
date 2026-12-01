// Events opened in this browser, so the host can find them again. There is no public list (spec 5.4).
export type Recent = { token: string; eventId: string; eventName: string };

const KEY = "basil-brass-recent";

export const recentText = () => {
  try {
    return localStorage.getItem(KEY) ?? "[]";
  } catch {
    return "[]"; // storage can be blocked; the page still works
  }
};

export function parseRecent(text: string): Recent[] {
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list)
      ? list.filter((r): r is Recent =>
        typeof r?.token === "string" && typeof r?.eventId === "string" && typeof r?.eventName === "string").slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

export function remember(event: Recent) {
  try {
    const rest = parseRecent(recentText()).filter((r) => r.token !== event.token);
    localStorage.setItem(KEY, JSON.stringify([event, ...rest].slice(0, 5)));
  } catch {
    // not remembering is harmless
  }
}
