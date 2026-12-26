import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = (_error, request, context) => {
  console.error(JSON.stringify({
    event: "application_error",
    route: context.routePath,
    type: context.routeType,
    method: request.method
  }));
};
