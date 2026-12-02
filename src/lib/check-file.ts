// Validates one event workbook. F-numbers are the rules in section 3.1 of the build spec.
import { WEB_LINK } from "./emails.ts";
import { unzipSync } from "fflate";
import readXlsxFile from "read-excel-file/node";
import { MAX_BYTES, TOO_BIG } from "./limits.ts";

const MAX_UNZIPPED = 20 * 1024 * 1024;
const MAX_GUESTS = 200;
const GUEST_COLUMNS = ["guest_id", "name", "email", "vip"];
const EVENT_COLUMNS = ["event_id", "event_name", "venue_capacity", "host_email", "reminder_gap_minutes", "rsvp_window_minutes"];

export type Issue = { sheet: string | null; row: number | null; column: string | null; message: string };
export type Guest = { row: number; id: string; name: string; email: string; vip: boolean };
export type EventDetails = {
  id: string; name: string; capacity: number; hostEmail: string; reminderGap: number; window: number;
};
export type CheckResult =
  | { ok: true; warnings: string[]; event: EventDetails; guests: Guest[] }
  | {
      ok: false; warnings: string[]; errors: Issue[]; wrongType?: true;
      /** Set when both are valid, so the host can be emailed the errors (E8). */
      host?: { eventId: string; email: string };
    };

type Cells = unknown[][];
type Row = { row: number; get: (column: string) => string };

const fileIssue = (message: string): Issue => ({ sheet: null, row: null, column: null, message });
const reject = (message: string, wrongType?: true): CheckResult =>
  ({ ok: false, warnings: [], errors: [fileIssue(message)], ...(wrongType && { wrongType }) });

// Text pasted from the web can carry invisible characters, which would pass the checks and then fail to send.
const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;
const text = (value: unknown) =>
  value === null || value === undefined ? ""
    : value instanceof Date ? value.toISOString().slice(0, 10) : String(value).replace(INVISIBLE, "").trim();
const key = (value: unknown) => text(value).toLowerCase().replace(/\s+/g, ""); // F6
const oneLine = (value: string) => value.replace(/\s+/g, " ");

const EMAIL = /^[^\s@<>(),;:"\\[\]]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}$/u;

// A typo in a domain is still a valid address, so the invitation would only bounce later. Warned about, never blocked.
const DOMAIN_TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gmaill.com": "gmail.com",
  "gnail.com": "gmail.com", "gmal.com": "gmail.com", "gmail.con": "gmail.com", "gmail.co": "gmail.com",
  "gmail.cm": "gmail.com", "gmail.om": "gmail.com", "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com",
  "hotmail.con": "hotmail.com", "yahho.com": "yahoo.com", "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com",
  "yahooo.com": "yahoo.com", "outlok.com": "outlook.com", "outllook.com": "outlook.com", "outlook.con": "outlook.com",
};
const domainTypo = (email: string) => {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return DOMAIN_TYPOS[domain] ? `"${domain}" may be a typo for ${DOMAIN_TYPOS[domain]}` : null;
};

export const isTestAddress = (email: string) => /(@(.+\.)?example\.com|\.test|\.invalid)$/i.test(email); // F18

// F17: Gmail ignores dots and anything after "+", so those are all the same inbox.
function mailbox(email: string) {
  const [local = "", domain = ""] = email.toLowerCase().split("@");
  const base = local.split("+")[0];
  return domain === "gmail.com" || domain === "googlemail.com" ? `${base.replaceAll(".", "")}@gmail.com` : `${base}@${domain}`;
}

function wholeNumber(value: string, min: number, max = Number.MAX_SAFE_INTEGER) {
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  return n >= min && n <= max ? n : null;
}

// F5, F7 to F10: find the header row, map the columns, drop blank rows.
function table(sheet: string, cells: Cells, required: string[], errors: Issue[], warnings: string[]) {
  const blank = (r: unknown[]) => r.every((c) => text(c) === "");
  const headerAt = cells.findIndex((r) => !blank(r));
  const header = headerAt < 0 ? [] : cells[headerAt];
  const columns = new Map<string, number>();
  const extra: string[] = [];
  header.forEach((cell, i) => {
    const name = required.find((c) => key(c) === key(cell));
    if (!name) {
      if (text(cell)) extra.push(text(cell));
    } else if (columns.has(name)) {
      errors.push({ sheet, row: headerAt + 1, column: name, message: `Column "${name}" appears twice. Keep one.` });
    } else columns.set(name, i);
  });
  for (const name of required) {
    if (!columns.has(name)) errors.push({ sheet, row: headerAt < 0 ? 1 : headerAt + 1, column: name, message: `Column "${name}" is missing` });
  }
  if (extra.length) warnings.push(`Ignored extra columns in ${sheet}: ${extra.join(", ")}.`);
  const rows: Row[] = cells.flatMap((r, i) =>
    headerAt < 0 || i <= headerAt || blank(r) ? [] : [{ row: i + 1, get: (c: string) => text(r[columns.get(c) ?? -1]) }],
  );
  return { rows, has: (c: string) => columns.has(c) };
}

export async function checkFile(fileName: string, bytes: Buffer, sendingAddress?: string): Promise<CheckResult> {
  if (bytes.length === 0) return reject("The file is empty.");
  if (bytes.length > MAX_BYTES) return reject(TOO_BIG);
  // An encrypted .xlsx and an old .xls share this container format.
  if (bytes.subarray(0, 4).toString("hex") === "d0cf11e0") {
    return bytes.includes(Buffer.from("EncryptedPackage", "utf16le"))
      ? reject("The file is password protected. Remove the password in Excel, then save it again.")
      : reject("This is an old Excel format. Save it as .xlsx and upload it again.", true);
  }
  if (!/\.xlsx$/i.test(fileName) || bytes.subarray(0, 2).toString() !== "PK") {
    return reject("This is not an .xlsx file. In Excel, use Save As and choose .xlsx.", true);
  }

  let sheets: { sheet: string; data: Cells }[];
  try {
    // shortcut: trusts the sizes the zip declares; if hostile files matter, stream with a byte cap.
    let unzipped = 0;
    unzipSync(bytes, { filter: (f) => ((unzipped += f.originalSize), false) });
    if (unzipped > MAX_UNZIPPED) return reject("The file is too large once opened. Remove extra sheets and formatting.");
    sheets = await readXlsxFile(bytes);
  } catch {
    return reject("The file is damaged or is not a real Excel file. Open it in Excel, save it as .xlsx and try again.");
  }

  const errors: Issue[] = [];
  const warnings: string[] = [];
  const guestSheet = sheets.find((s) => key(s.sheet) === "guests");
  const eventSheet = sheets.find((s) => key(s.sheet) === "event");
  const ignored = sheets.filter((s) => s !== guestSheet && s !== eventSheet).map((s) => s.sheet);
  if (ignored.length) warnings.push(`Ignored extra sheets: ${ignored.join(", ")}.`);
  for (const [found, name] of [[guestSheet, "Guests"], [eventSheet, "Event"]] as const) {
    if (!found) errors.push({ sheet: name, row: null, column: null, message: `Sheet "${name}" is missing` });
  }

  const guests: Guest[] = [];
  if (guestSheet) {
    const { rows, has } = table("Guests", guestSheet.data, GUEST_COLUMNS, errors, warnings);
    if (rows.length === 0) errors.push({ sheet: "Guests", row: null, column: null, message: "Guest list is empty" });
    if (rows.length > MAX_GUESTS) {
      errors.push({ sheet: "Guests", row: null, column: null, message: `Too many guests: ${rows.length}. The limit is ${MAX_GUESTS}.` });
    }
    const ids = new Map<string, number>();
    const emails = new Map<string, number>();
    for (const { row, get } of rows.length > MAX_GUESTS ? [] : rows) {
      const bad = (column: string, message: string) => {
        if (has(column)) errors.push({ sheet: "Guests", row, column, message });
      };
      const unique = (seen: Map<string, number>, value: string, column: string, label: string) => {
        const first = seen.get(value.toLowerCase());
        if (first) bad(column, `${label} is the same as in row ${first}`);
        else seen.set(value.toLowerCase(), row);
      };

      const id = get("guest_id"); // F14
      if (!id) bad("guest_id", "Guest ID is missing");
      else if (id.length > 30) bad("guest_id", "Guest ID is longer than 30 characters");
      else if (/[|[\]\r\n]/.test(id)) bad("guest_id", "Guest ID cannot contain |, [, ] or line breaks");
      else unique(ids, id, "guest_id", "Guest ID");

      const name = oneLine(get("name")); // F15
      if (!name) bad("name", "Name is missing");
      else if (name.length > 80) bad("name", "Name is longer than 80 characters");
      else if (WEB_LINK.test(name)) bad("name", "Name cannot contain a web link");

      const email = get("email"); // F16, F17
      if (!email) bad("email", "Email is missing");
      else if (email.length > 254 || !EMAIL.test(email)) bad("email", "Enter one email address, like name@company.com");
      else if (sendingAddress && mailbox(email) === mailbox(sendingAddress)) {
        bad("email", "This is the address that sends the invitations, so replies could not be read. Use another address.");
      } else unique(emails, email, "email", "Email");

      const typo = email && EMAIL.test(email) ? domainTypo(email) : null;
      if (typo) warnings.push(`Guests, row ${row}: ${typo}. Check ${email} before you start.`);

      const vip = get("vip").toLowerCase(); // F19
      if (vip !== "yes" && vip !== "no") bad("vip", vip ? "VIP must be Yes or No" : "VIP is blank. Enter Yes or No");

      guests.push({ row, id, name, email, vip: vip === "yes" });
    }
  }

  let event: EventDetails | undefined;
  let host: { eventId: string; email: string } | undefined;
  if (eventSheet) {
    const { rows, has } = table("Event", eventSheet.data, EVENT_COLUMNS, errors, warnings);
    if (rows.length !== 1) { // F20
      errors.push({ sheet: "Event", row: null, column: null, message: `The Event sheet needs exactly one row of details. It has ${rows.length}.` });
    } else {
      const { row, get } = rows[0];
      const bad = (column: string, message: string) => {
        if (has(column)) errors.push({ sheet: "Event", row, column, message });
      };

      const id = get("event_id"); // F21
      if (!id) bad("event_id", "Event ID is missing");
      else if (id.length > 20) bad("event_id", "Event ID is longer than 20 characters");
      else if (/[[\]\r\n]/.test(id)) bad("event_id", "Event ID cannot contain brackets or line breaks");

      const name = oneLine(get("event_name")); // F22
      if (!name) bad("event_name", "Event name is missing");
      else if (name.length > 120) bad("event_name", "Event name is longer than 120 characters");
      else if (WEB_LINK.test(name)) bad("event_name", "Event name cannot contain a web link");

      const hostEmail = get("host_email"); // F25
      const hostOk = hostEmail.length <= 254 && EMAIL.test(hostEmail);
      if (!hostEmail) bad("host_email", "Host email is missing");
      else if (!hostOk) bad("host_email", "Enter one email address for the host");
      else if (domainTypo(hostEmail)) warnings.push(`Event: ${domainTypo(hostEmail)}. The report would not reach the host.`);
      // F21: no host email without a usable event ID, because the subject needs it.
      if (hostOk && id && id.length <= 20 && !/[[\]\r\n]/.test(id)) host = { eventId: id, email: hostEmail };

      const number = (column: string, label: string, max?: number) => {
        const n = wholeNumber(get(column), 1, max);
        if (n === null) {
          bad(column, get(column)
            ? `${label} must be a whole number ${max ? `from 1 to ${max.toLocaleString("en-IN")}` : "of 1 or more"}`
            : `${label} is missing`);
        }
        return n;
      };
      const capacity = number("venue_capacity", "Venue capacity", 10000); // F23
      const window = number("rsvp_window_minutes", "RSVP window", 10080); // F27
      const reminderGap = number("reminder_gap_minutes", "Reminder gap"); // F26
      if (reminderGap !== null && window !== null && reminderGap >= window) {
        bad("reminder_gap_minutes", "Reminder gap must be less than the RSVP window");
      }
      if (window !== null && window > 120) { // F28
        warnings.push(`The RSVP window is ${window} minutes. The owner expects the headcount within 2 hours (120 minutes).`);
      }
      if (capacity !== null && window !== null && reminderGap !== null) {
        event = { id, name, capacity, hostEmail, reminderGap, window };
      }
    }
  }

  return errors.length || !event ? { ok: false, warnings, errors, host } : { ok: true, warnings, event, guests };
}
