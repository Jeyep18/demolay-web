import { appendFile } from "node:fs/promises";
import { calendarNeedsRefresh } from "../src/lib/chapter-events.ts";
import { visitorOrigin } from "../src/lib/visitor-site.ts";

const response = await fetch(new URL("/events", visitorOrigin), {
  cache: "no-store",
  redirect: "error",
  signal: AbortSignal.timeout(10000),
});
if (!response.ok) throw new Error("Could not check the live visitor calendar.");

const html = await response.text();
const date = html.match(
  /<meta name="chapter-calendar-upcoming-through" content="(\d{4}-\d{2}-\d{2})"/,
)?.[1];
const refresh = calendarNeedsRefresh(date);
if (process.env.GITHUB_OUTPUT) {
  await appendFile(process.env.GITHUB_OUTPUT, "refresh=" + refresh + "\n");
}
console.log(
  refresh
    ? "The approved visitor calendar needs a date refresh."
    : "The visitor calendar has no expired upcoming dates.",
);
