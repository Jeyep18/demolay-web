import manifest from "../data/static-manifest.json" with { type: "json" };
import type { AdminCrashReport } from "./crash-api.ts";
import { HttpError } from "./http.ts";

type Failure = {
  event: "staff_request_failed" | "page_request_failed";
  request: Request;
  status: number;
  error?: unknown;
};

const safeType = /^[A-Za-z]{1,40}$/;
const safeCode = /^(?:[0-9A-Z]{5}|E[A-Z]{3,20})$/;
const apiSegment = /^[a-z][a-z-]{0,39}$/;
const pageSections = new Set(Object.keys(manifest.routes).map((route) => route.split("/")[1]));

const allowed = (pattern: RegExp, value: unknown) =>
  typeof value === "string" && pattern.test(value) ? value : undefined;

const isApi = (request: Request) => new URL(request.url).pathname.startsWith("/api/");

function routeOf(request: Request) {
  const api = isApi(request);
  return new URL(request.url).pathname
    .split("/")
    .slice(0, 8)
    .map((segment, at) => {
      const known = api ? apiSegment.test(segment) : at === 1 && pageSections.has(segment);
      return segment === "" || known ? segment : ":value";
    })
    .join("/");
}

const describe = (error: unknown) => {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  return { type: allowed(safeType, name), code: allowed(safeCode, code) };
};

export function logFailure({ event, request, status, error }: Failure) {
  const known = error instanceof HttpError;
  console.error(
    JSON.stringify({
      event,
      route: routeOf(request),
      method: request.method,
      status,
      operation: known ? error.operation : undefined,
      ...describe(known ? error.cause : error),
    }),
  );
}

export function logAuthLibrary(level: string, _message: string, detail?: unknown) {
  if (level === "error" || level === "warn")
    console.error(JSON.stringify({ event: "auth_library_notice", level, ...describe(detail) }));
}

export function logAdminCrash(report: AdminCrashReport) {
  console.error(JSON.stringify({ event: "admin_browser_error", ...report }));
}

export async function answerPage(
  request: Request,
  answer: () => Promise<Response>,
  protect: (unavailable: Response) => Response,
): Promise<Response> {
  try {
    const response = await answer();
    if (response.status >= 500 && !isApi(request))
      logFailure({ event: "page_request_failed", request, status: response.status });
    return response;
  } catch (error) {
    logFailure({ event: "page_request_failed", request, status: 500, error });
    return protect(new Response("The website is temporarily unavailable.", { status: 500 }));
  }
}
