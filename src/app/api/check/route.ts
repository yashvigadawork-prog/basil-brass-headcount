import { checkFile, isTestAddress, type Issue } from "@/lib/check-file";
import { MAX_BYTES, ONE_FILE, TOO_BIG } from "@/lib/limits";

export type Preview = {
  eventId: string; eventName: string; guests: number; vips: number; capacity: number;
  reminderMinutes: number[]; windowMinutes: number; testGuests: number; hostIsTest: boolean;
};
export type CheckResponse =
  | { ok: true; warnings: string[]; preview: Preview }
  | { ok: false; warnings?: string[]; errors: Issue[] };

const failure = (status: number, message: string) =>
  Response.json({ ok: false, errors: [{ sheet: null, row: null, column: null, message }] } satisfies CheckResponse, { status });

export async function POST(request: Request) {
  try {
    const form = await request.formData().catch(() => null);
    const files = form ? [...form.values()].filter((v) => typeof v !== "string") : [];
    if (files.length > 1) return failure(400, ONE_FILE);
    const file = form?.get("file");
    if (!file || typeof file === "string") return failure(400, 'Send one .xlsx file in a form field called "file".');
    if (file.size > MAX_BYTES) return failure(422, TOO_BIG);

    const result = await checkFile(file.name, Buffer.from(await file.arrayBuffer()), process.env.GMAIL_ADDRESS);
    if (!result.ok) {
      return Response.json({ ok: false, errors: result.errors, warnings: result.warnings } satisfies CheckResponse,
        { status: result.wrongType ? 400 : 422 });
    }
    const { event, guests, warnings } = result;
    return Response.json({
      ok: true,
      warnings,
      preview: {
        eventId: event.id,
        eventName: event.name,
        guests: guests.length,
        vips: guests.filter((g) => g.vip).length,
        capacity: event.capacity,
        // At most 2 reminders, and none at or after close.
        reminderMinutes: [1, 2].map((n) => n * event.reminderGap).filter((m) => m < event.window),
        windowMinutes: event.window,
        testGuests: guests.filter((g) => isTestAddress(g.email)).length,
        hostIsTest: isTestAddress(event.hostEmail),
      },
    } satisfies CheckResponse);
  } catch (error) {
    console.error("check failed", error);
    return failure(500, "Something went wrong while checking the file. Try again.");
  }
}

const wrongMethod = () => {
  const response = failure(405, "Use POST to check a file.");
  response.headers.set("Allow", "POST");
  return response;
};
export { wrongMethod as GET, wrongMethod as PUT, wrongMethod as PATCH, wrongMethod as DELETE };
