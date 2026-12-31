import { useEffect } from "react";
import type { AdminCrashReport } from "../../server/crash-api.ts";
import { parseLocation } from "./admin-url.ts";

const MAX_BACKGROUND_REPORTS = 5;

export function describeCrash(
  error: unknown,
  source: AdminCrashReport["source"],
  { origin, search }: Pick<Location, "origin" | "search">,
): AdminCrashReport {
  const { name, message, stack } = error instanceof Error ? error : new Error();
  const reactError = /^Minified React error #(\d{1,4});/.exec(message)?.[1];
  const places = (stack ?? "")
    .split("\n")
    .filter((line) => line.includes(`${origin}/assets/`))
    .flatMap(
      (line) => /\/assets\/([\w.-]{1,80}\.js:\d{1,7}:\d{1,7})\)?$/.exec(line.trim())?.[1] ?? [],
    )
    .slice(0, 5);
  return {
    section: parseLocation(Object.fromEntries(new URLSearchParams(search))).section,
    source,
    type: !(error instanceof Error)
      ? "NotAnError"
      : /^[A-Za-z]{1,40}$/.test(name)
        ? name
        : "UnnamedError",
    ...(reactError && { reactError: Number(reactError) }),
    places,
  };
}

async function send(report: AdminCrashReport): Promise<boolean> {
  try {
    const session = await fetch("/api/admin/session", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!session.ok) return false;
    const { csrfToken } = (await session.json()) as { csrfToken: string };
    const response = await fetch("/api/admin/crash", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      body: JSON.stringify(report),
      keepalive: true,
    });
    return response.ok;
  } catch {
    // The network is down, so there is nowhere to record it; the crash screen tells the person.
    return false;
  }
}

export function createCrashReporter(deliver = send) {
  const reports = new Map<string, Promise<boolean>>();
  let backgroundReports = 0;
  return async (report: AdminCrashReport): Promise<boolean> => {
    const key = JSON.stringify(report);
    const earlier = reports.get(key);
    if (earlier) return earlier;
    if (report.source !== "screen" && ++backgroundReports > MAX_BACKGROUND_REPORTS) return false;
    const delivery = deliver(report);
    reports.set(key, delivery);
    const delivered = await delivery;
    if (!delivered) reports.delete(key);
    return delivered;
  };
}
export const reportCrash = createCrashReporter();

export const settledWithin = (work: Promise<unknown>, milliseconds: number) =>
  Promise.race([work, new Promise((resolve) => setTimeout(resolve, milliseconds))]);

export function useCrashReports() {
  useEffect(() => {
    const report = (error: unknown, source: "script" | "promise") => {
      const crash = describeCrash(error, source, window.location);
      // Browser extensions also raise errors on this page; only ours have a place in /assets.
      if (crash.places.length) void reportCrash(crash);
    };
    const onError = (event: ErrorEvent) => report(event.error, "script");
    const onRejection = (event: PromiseRejectionEvent) => report(event.reason, "promise");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
}
