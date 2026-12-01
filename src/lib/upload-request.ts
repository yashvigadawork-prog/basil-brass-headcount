// Shared by /api/check and /api/upload: read one file from the form and validate it.
import { checkFile, type CheckResult, type Issue } from "./check-file.ts";
import { MAX_BYTES, ONE_FILE, TOO_BIG } from "./limits.ts";

export type Failure = { ok: false; warnings?: string[]; errors: Issue[] };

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
    return {
      response: Response.json({ ok: false, errors: result.errors, warnings: result.warnings } satisfies Failure,
        { status: result.wrongType ? 400 : 422 }),
    };
  }
  return { result, bytes, form };
}
