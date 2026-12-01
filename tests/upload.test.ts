// How the web API treats bad requests (F1, W15). No network, no database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ONE_FILE } from "../src/lib/limits.ts";
import { readUpload, wrongMethod } from "../src/lib/upload-request.ts";

const post = (body?: FormData | string) => new Request("http://localhost/api/upload", { method: "POST", body });
async function refused(request: Request, status: number, message: RegExp | string) {
  const { response } = await readUpload(request);
  assert.equal(response?.status, status);
  const result = await response!.json();
  assert.equal(result.ok, false);
  if (typeof message === "string") assert.equal(result.errors[0].message, message);
  else assert.match(result.errors[0].message, message);
}

test("two files are refused (F1)", async () => {
  const form = new FormData();
  form.append("file", new File(["a"], "a.xlsx"));
  form.append("file", new File(["b"], "b.xlsx"));
  await refused(post(form), 400, ONE_FILE);
});

test("no file, the wrong field, the wrong type or method get a plain JSON error (W15)", async () => {
  await refused(post(), 400, /one \.xlsx file/);
  await refused(post("not a form"), 400, /one \.xlsx file/);
  const form = new FormData();
  form.set("other", new File(["a"], "a.xlsx"));
  await refused(post(form), 400, /"file"/);
  const response = wrongMethod("POST", "Use POST to upload a file.")();
  assert.deepEqual([response.status, response.headers.get("Allow")], [405, "POST"]);
});
