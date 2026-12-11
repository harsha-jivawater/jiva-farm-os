// Bound both the request and response body read. Aborting also stops the transfer.
export async function withUploadDeadline<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(message));
          controller.abort();
        }, milliseconds);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function uploadVisitEvidence(
  reportId: string,
  fieldName: string,
  file: File
) {
  const payload = await withUploadDeadline(async (signal) => {
    const response = await fetch("/api/visit-report-uploads/upload-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ reportId, fieldName, fileName: file.name, fileSize: file.size, mimeType: file.type })
    });
    if (response.status === 401) {
      throw new Error("Your session has expired. Sign in in another tab, then retry here. Your entered report is still on this page.");
    }
    const data = await response.json().catch(() => null) as {
      signedUrl?: string; path?: string; reference?: string; contentType?: string; error?: string;
    } | null;
    if (!response.ok || !data?.signedUrl || !data.path || !data.reference) {
      throw new Error(data?.error ?? `Could not start uploading ${file.name}. Please retry.`);
    }
    return { ...data, signedUrl: data.signedUrl, path: data.path, reference: data.reference };
  }, 30_000, "Starting the upload took too long. Check your connection and submit again. Your entries and selected files are still here.");

  await withUploadDeadline(async (signal) => {
    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", new File([file], file.name, { type: payload.contentType || file.type || "application/octet-stream" }));
    // The server-issued signed URL authorizes this upload; no browser auth refresh
    // or auth lock is needed during the file transfer.
    const response = await fetch(payload.signedUrl, { method: "PUT", body, signal });
    if (!response.ok) {
      throw new Error(`Could not upload ${file.name}. Check your connection and submit again.`);
    }
  }, 180_000, `Uploading ${file.name} took too long. Check your connection and submit again. Your entries and selected files are still here.`);
  return { path: payload.path, reference: payload.reference };
}
