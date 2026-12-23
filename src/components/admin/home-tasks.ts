// Turns the work summary into the short list each person sees on Home.
import type { AdminLocation, FinanceView } from "./admin-url.ts";
import { contentAt } from "./admin-url.ts";
import type { Content, Session } from "./shared";
import { dateText, recordStatus, type Tone } from "./status.ts";

export type WorkItem = Pick<
  Content,
  | "id"
  | "kind"
  | "title"
  | "status"
  | "updated_at"
  | "mine"
  | "was_published"
  | "is_approved"
  | "update_state"
>;
export type FinanceItem = {
  type: "entry" | "budget" | "attribution" | "reconciliation" | "report";
  id: string;
  term_id: string;
  term: string;
  title: string;
  amount_centavos: number | null;
  mine: boolean;
  at: string;
};
export type WorkSummary = {
  content: WorkItem[];
  finance: {
    independent_review: boolean;
    items: FinanceItem[];
    reports: {
      id: string;
      term_id: string;
      title: string;
      update_state: "waiting" | "failed";
      at: string;
    }[];
  } | null;
  last_update_at: string | null;
};
export type Task = {
  key: string;
  label: string;
  tone: Tone;
  title: string;
  meta: string;
  to: AdminLocation;
};
export type HomeTasks = { todo: Task[]; inProgress: Task[] };

const kindNames: Record<Content["kind"], string> = {
  event: "Event",
  article: "Article",
  history: "History",
  officer: "Past Master Councilor",
  settings: "Page text",
  policy: "Policy",
};
const financeWork: Record<FinanceItem["type"], { one: string; many: string; view: FinanceView }> = {
  entry: { one: "Finance entry", many: "finance entries", view: "money" },
  budget: { one: "Project budget", many: "project budgets", view: "projects" },
  attribution: { one: "Public credit line", many: "public credit lines", view: "projects" },
  reconciliation: { one: "Balance check", many: "balance checks", view: "money" },
  report: { one: "Term report", many: "term reports", view: "end-of-term" },
};

export function homeTasks(
  work: WorkSummary,
  { role, capabilities = [] }: Pick<Session, "role" | "capabilities">,
): HomeTasks {
  const owner = role === "owner";
  const reviewer = owner || capabilities.includes("financial_reviewer");
  const problems: Task[] = [];
  const reviews: Task[] = [];
  const drafts: Task[] = [];
  const inProgress: Task[] = [];

  for (const item of work.content) {
    // Editors cannot open policies, so policy work is listed for owners only.
    if (item.kind === "policy" && !owner) continue;
    const to = contentAt(item);
    const status = recordStatus(item);
    const meta = (text: string) => [kindNames[item.kind], text].join(" · ");
    const base = { title: item.title, to };
    const edited = `edited ${dateText(item.updated_at)}`;
    if (item.status === "submitted")
      (owner ? reviews : inProgress).push({
        ...base,
        key: `approve-${item.id}`,
        label: owner ? "Review" : "With an owner",
        tone: owner ? "action" : "waiting",
        meta: meta(`sent ${dateText(item.updated_at)}`),
      });
    // Other people's drafts stay in the section lists: they are not this person's work.
    if (item.status === "draft" && item.mine)
      drafts.push({
        ...base,
        key: `draft-${item.id}`,
        label: "Finish draft",
        tone: "neutral",
        meta: meta(status.note ? `${edited} · ${status.note}` : edited),
      });
    if (
      item.kind !== "policy" &&
      (item.update_state === "waiting" || item.update_state === "failed")
    ) {
      const failed = item.update_state === "failed";
      const removal = !item.is_approved;
      (failed && owner ? problems : inProgress).push({
        ...base,
        key: `update-${item.id}`,
        label: failed
          ? "Website update failed"
          : removal
            ? "Being removed"
            : "Approved, not public yet",
        tone: failed ? "problem" : "waiting",
        meta: meta(
          failed
            ? "retries automatically"
            : removal
              ? "still public until the next update"
              : "goes live with the next update",
        ),
      });
    }
  }

  if (work.finance) {
    // Records of the same type and term share one row; a single record opens directly.
    const rows = new Map<string, { item: FinanceItem; count: number; act: boolean }>();
    for (const item of work.finance.items) {
      const act = reviewer && !(item.mine && work.finance.independent_review);
      const key = `${act}-${item.type}-${item.term_id}`;
      const row = rows.get(key);
      if (row) row.count++;
      else rows.set(key, { item, count: 1, act });
    }
    for (const [key, { item, count, act }] of rows) {
      const { one, many, view } = financeWork[item.type];
      (act ? reviews : inProgress).push({
        key,
        label: act ? "Review" : "With a reviewer",
        tone: act ? "action" : "waiting",
        title:
          count > 1
            ? `${count} ${many}`
            : `${one}: ${item.type === "reconciliation" ? dateText(item.title) : item.title}`,
        meta: `Finances · ${item.term}`,
        to: {
          section: "finances",
          view,
          term: item.term_id,
          ...(item.type === "reconciliation"
            ? { id: "check" }
            : item.type !== "report" && count === 1 && { id: item.id }),
        },
      });
    }
    for (const report of work.finance.reports) {
      const failed = report.update_state === "failed";
      (failed && owner ? problems : inProgress).push({
        key: `report-${report.id}`,
        label: failed ? "Website update failed" : "Approved, not public yet",
        tone: failed ? "problem" : "waiting",
        title: `Term report: ${report.title}`,
        meta: `Finances · ${failed ? "retries automatically" : "changes with the next update"}`,
        to: { section: "finances", view: "end-of-term", term: report.term_id },
      });
    }
  }

  return { todo: [...problems, ...reviews, ...drafts], inProgress };
}
