import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadVisitEvidence, withUploadDeadline } from "@/lib/pilots/upload-evidence";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const file = () => new File(["evidence"], "report.xlsx", { type: "application/octet-stream" });
const signed = () => Response.json({ signedUrl: "https://storage.example/upload?token=test", path: "visit-reports/report/file", reference: "storage:report/file", contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

describe("bounded visit evidence uploads", () => {
  it("aborts stalled work and releases the timer", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const result = withUploadDeadline((value) => { signal = value; return new Promise(() => {}); }, 100, "Retry upload");
    const assertion = expect(result).rejects.toThrow("Retry upload");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("clears the deadline after success", async () => {
    vi.useFakeTimers();
    await expect(withUploadDeadline(async () => "saved", 100, "timeout")).resolves.toBe("saved");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("uploads with the signed URL and canonical MIME without browser auth", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(signed()).mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetcher);
    await expect(uploadVisitEvidence("report", "data_sheet_link", file())).resolves.toEqual({ path: "visit-reports/report/file", reference: "storage:report/file" });
    expect(fetcher.mock.calls[1][0]).toBe("https://storage.example/upload?token=test");
    const options = fetcher.mock.calls[1][1];
    expect(options.method).toBe("PUT");
    expect((options.body.get("") as File).type).toContain("spreadsheetml");
  });
  it("does not transfer files with an expired session", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("", { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(uploadVisitEvidence("report", "report_link", file())).rejects.toThrow("Sign in in another tab");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("handles a non-JSON gateway failure with an actionable error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Bad gateway", { status: 502 })));
    await expect(uploadVisitEvidence("report", "report_link", file())).rejects.toThrow("Please retry");
  });
  it("does not return a reference when storage rejects the upload", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(signed()).mockResolvedValueOnce(new Response("", { status: 403 })));
    await expect(uploadVisitEvidence("report", "report_link", file())).rejects.toThrow("Could not upload");
  });
  it("bounds a stalled upload-start response body", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 200, ok: true, json: () => new Promise(() => {}) }));
    const assertion = expect(uploadVisitEvidence("report", "report_link", file())).rejects.toThrow("Starting the upload took too long");
    await vi.advanceTimersByTimeAsync(30_000);
    await assertion;
  });
  it("bounds a stalled storage transfer", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(signed()).mockImplementationOnce(() => new Promise(() => {})));
    const assertion = expect(uploadVisitEvidence("report", "report_link", file())).rejects.toThrow("Uploading report.xlsx took too long");
    await vi.advanceTimersByTimeAsync(180_001);
    await assertion;
  });
});
