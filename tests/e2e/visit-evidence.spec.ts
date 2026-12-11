import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "@playwright/test";

// Exercise the production helpers with real browser FormData, validation and
// submit events, without writing synthetic reports to a real user's account.
const helpers = ["upload-evidence", "submit-uploaded-evidence"].map((name) =>
  ts.transpileModule(readFileSync(`lib/pilots/${name}.ts`, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
).join("\n");

test("uploaded evidence submits once without resending file bodies", async ({ page }) => {
  await page.route("https://upload-test.example/**", async (route) => {
    if (route.request().method() === "PUT") {
      expect(route.request().headers()["content-type"]).toContain("multipart/form-data");
      await route.fulfill({ json: { Key: "file" } });
    } else {
      await route.fulfill({ contentType: "text/html", body: '<form><input name="title" required value="Visit 7"><input name="report_link" type="hidden"><input name="report_link_file" type="file"><button>Submit</button></form>' });
    }
  });
  await page.route("**/api/visit-report-uploads/upload-url", (route) => route.fulfill({ json: {
    signedUrl: "https://upload-test.example/storage", path: "file", reference: "storage:file", contentType: "application/pdf"
  } }));
  await page.goto("https://upload-test.example/");
  await page.addScriptTag({ content: `var exports = {}; ${helpers}` });
  const result = await page.evaluate(async () => {
    const api = (window as unknown as { exports: {
      uploadVisitEvidence: (id: string, field: string, file: File) => Promise<{ reference: string }>;
      submitUploadedEvidence: (form: HTMLFormElement, refs: Map<string, string>, files: HTMLInputElement[], bypass: (value: boolean) => void) => void;
    } }).exports;
    const form = document.querySelector("form")!;
    const input = form.querySelector<HTMLInputElement>('input[type="file"]')!;
    const transfer = new DataTransfer();
    transfer.items.add(new File(["report"], "visit.pdf", { type: "application/pdf" }));
    input.files = transfer.files;
    let submissions = 0;
    let attachedFile = true;
    let reference = "";
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      submissions++;
      const data = new FormData(form);
      attachedFile = data.has("report_link_file");
      reference = String(data.get("report_link"));
    });
    const uploaded = await api.uploadVisitEvidence("report", "report_link", input.files[0]);
    api.submitUploadedEvidence(form, new Map([["report_link", uploaded.reference]]), [input], () => {});
    return { submissions, attachedFile, reference };
  });
  expect(result).toEqual({ submissions: 1, attachedFile: false, reference: "storage:file" });
});
