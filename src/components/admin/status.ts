// One vocabulary for the state of a record. A record has a working copy (draft, awaiting approval)
// and, once approved, a public copy that changes only when the daily website update succeeds.
import type { Content } from "./shared";

export type Tone = "neutral" | "action" | "waiting" | "good" | "problem";
export type Status = { label: string; tone: Tone; note?: string };
export type StatusSource = Pick<Content, "status" | "is_approved" | "update_state">;

const publicCopy = ({ is_approved, update_state }: StatusSource) =>
  !is_approved
    ? undefined
    : update_state === "done"
      ? "The approved version is still public."
      : update_state === "failed"
        ? "An earlier approved version is waiting because the website update failed. It retries automatically."
        : update_state === "waiting"
          ? "An earlier approved version is waiting for the website update."
          : "An earlier version was approved.";

export function contentStatus(record: StatusSource): Status {
  const { status, update_state: update } = record;
  if (status === "draft" || status === "submitted") {
    const note = publicCopy(record);
    return {
      ...(status === "draft"
        ? { label: "Draft", tone: "neutral" as const }
        : { label: "Awaiting approval", tone: "action" as const }),
      ...(note ? { note } : {}),
    };
  }
  if (status === "archived")
    return update === "waiting" || update === "failed"
      ? {
          label: update === "failed" ? "Removal failed" : "Archived, removal waiting",
          tone: update === "failed" ? "problem" : "waiting",
          note: "It stays public until a website update succeeds.",
        }
      : { label: "Archived", tone: "neutral" };
  if (update === "done") return { label: "Live", tone: "good" };
  if (update === "failed")
    return {
      label: "Website update failed",
      tone: "problem",
      note: "It is approved but not public yet. The update retries automatically.",
    };
  return update === "waiting"
    ? { label: "Approved, waiting for website update", tone: "waiting" }
    : { label: "Approved", tone: "waiting", note: "No website update is recorded yet." };
}

// The public policy pages do not read these records, so an approved policy is never called live.
export function recordStatus(record: StatusSource & Pick<Content, "kind">): Status {
  if (record.kind !== "policy") return contentStatus(record);
  return record.status === "published"
    ? { label: "Approved", tone: "neutral" }
    : contentStatus({ status: record.status });
}

// .github/workflows/publish.yml runs daily at 16:17 UTC, 12:17 AM in the Philippines.
export function nextUpdate(now: Date): Date {
  const next = new Date(now);
  next.setUTCHours(16, 17, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}
const manila = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", ...options });
const dateTime = manila({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const date = manila({ month: "short", day: "numeric", year: "numeric" });
export const dateTimeText = (value: string | Date) => dateTime.format(new Date(value));
export const dateText = (value: string | Date) => date.format(new Date(value));
