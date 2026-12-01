// Shared by /api/check and /api/upload: read one file from the form and validate it.
import { checkFile, type CheckResult, type Issue } from "./check-file.ts";
import { db } from "./db.ts";
import { emailFileErrors, type Emailed } from "./file-errors.ts";
import { gmailCredentials, gmailMailer } from "./gmail.ts";
import { MAX_BYTES, ONE_FILE, TOO_BIG } from "./limits.ts";
import { fingerprint } from "./runs.ts";

export type Failure = { ok: false; warnings?: string[]; errors: Issue[]; emailed?: Emailed };

export const failure = (status: number, message: string) =>
  Response.json({ ok: false, errors: [{ sheet: null, row: null, column: null, message }] } satisfies Failure, { status });

export function wrongMethod(allow: "GET" | "POST", message: string) {
  return () => {
    const response = failure(405, message);
    response.headers.set("Allow", allow);
    return response;
  };
}

type Valid = Extract<CheckResult, { ok: true }>;
type Invalid = Extract<CheckResult, { ok: false }>;

/** Vercel sets this header itself, so a visitor cannot fake it there. */
export const visitorAddress = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";

// A failed email must never hide the errors on screen.
async function tellHost(request: Request, result: Invalid, bytes: Buffer) {
  const sql = db();
  const credentials = gmailCredentials();
  if (!result.host || !sql || !credentials) return undefined;
  const mailer = gmailMailer(credentials);
  try {
    return (await emailFileErrors(sql, mailer, {
      print: fingerprint(bytes), host: result.host, errors: result.errors, visitor: visitorAddress(request),
    })) ?? undefined;
  } catch (error) {
    console.error("file error email failed", error);
    return undefined;
  } finally {
    mailer.close();
  }
}

export async function readUpload(
  request: Request,
): Promise<{ response: Response } | { response?: undefined; result: Valid; bytes: Buffer; form: FormData }> {
  const form = await request.formData().catch(() => null);
  const files = form ? [...form.values()].filter((v) => typeof v !== "string") : [];
  if (files.length > 1) return { response: failure(400, ONE_FILE) };
  const file = form?.get("file");
  if (!form || !file || typeof file === "string") {
    return { response: failure(400, 'Send one .xlsx file in a form field called "file".') };
  }
  if (file.size > MAX_BYTES) return { response: failure(422, TOO_BIG) };

  const bytes = Buffer.from(await file.arrayBuffer());
  const result = await checkFile(file.name, bytes, process.env.GMAIL_ADDRESS);
  if (!result.ok) {
    const emailed = await tellHost(request, result, bytes);
    return {
      response: Response.json({ ok: false, errors: result.errors, warnings: result.warnings, emailed } satisfies Failure,
        { status: result.wrongType ? 400 : 422 }),
    };
  }
  return { result, bytes, form };
}
