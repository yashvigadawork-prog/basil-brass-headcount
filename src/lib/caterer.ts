// The app never contacts the caterer (an assignment constraint). It only writes a draft that opens in the
// host's own Gmail. The host chooses the address and presses Send there. Nothing here sends or saves anything.
export type Draft = { subject: string; body: string };

/** Totals and food needs only: a caterer does not need the guest list. */
export function catererDraft(eventId: string, eventName: string, report: string): Draft {
  const lines = report.split("\n");
  const totals = lines.slice(lines.findIndex((l) => l.startsWith("Total headcount:")))
    .filter((l) => !l.startsWith("INCOMPLETE:")) // a note to the host, shown on screen instead
    .join("\n").trim();
  return {
    subject: `[${eventId}] Headcount for ${eventName}`,
    body: `Hello,\n\nHere is the final headcount for ${eventName}.\n\n${totals}\n\nPlease let us know if you need anything else.\n\nWarm regards,\nBasil & Brass`,
  };
}

/** One plain address, so a comma cannot add a second recipient. */
export const isOneAddress = (value: string) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(value.trim());

export const gmailComposeUrl = (to: string, draft: Draft) =>
  `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to.trim())}&su=${
    encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;

export const mailAppUrl = (to: string, draft: Draft) =>
  `mailto:${encodeURIComponent(to.trim()).replace("%40", "@")}?subject=${
    encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body.replace(/\n/g, "\r\n"))}`;
