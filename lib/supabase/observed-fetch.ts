// Never log request URLs, filters, headers, errors or response bodies.
export const observedFetch: typeof fetch = async (input, init) => {
  const start = performance.now();
  let status = 0;
  try {
    const response = await fetch(input, init);
    status = response.status;
    return response;
  } finally {
    const elapsedMs = Math.round(performance.now() - start);
    if (!status || status >= 400 || elapsedMs >= 1500) {
      const path = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const resource = path.match(/\/rest\/v1\/(?:rpc\/)?([a-z_0-9]+)(?:\?|$)/i)?.[1] ?? "other";
      console.warn(JSON.stringify({event: "backend_request", resource, elapsedMs, status}));
    }
  }
};
