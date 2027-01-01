// Sections of the staff admin and the address of each one. An address holds only a section and a
// record id, so nothing from a draft or a person ends up in browser history.
import { fixedPages } from "./content/content-data.ts";
import type { Content, Kind, Session } from "./shared";

export type SectionId =
  | "home"
  | "events"
  | "articles"
  | "history"
  | "officers"
  | "photos"
  | "page-text"
  | "finances"
  | "staff"
  | "policies"
  | "updates";
export type FinanceView = "money" | "projects" | "end-of-term" | "settings";
export type AdminLocation = {
  section: SectionId;
  id?: string;
  // A website record shown as visitors will see it, with its next step.
  step?: "review";
  view?: FinanceView;
  term?: string;
  // For a new finance record: the project it is for, or the record it is copied from.
  project?: string;
  from?: string;
};
export type Section = {
  id: SectionId;
  label: string;
  group: "" | "Website" | "Finances" | "Owner tools";
  access?: "owner" | "finance";
  kind?: Kind;
};

export const sections: Section[] = [
  { id: "home", label: "Home", group: "" },
  { id: "events", label: "Events", group: "Website", kind: "event" },
  { id: "articles", label: "Articles", group: "Website", kind: "article" },
  { id: "history", label: "History", group: "Website", kind: "history" },
  { id: "officers", label: "Past Master Councilors", group: "Website", kind: "officer" },
  { id: "photos", label: "Photos", group: "Website" },
  { id: "page-text", label: "Page text", group: "Website", kind: "settings" },
  { id: "finances", label: "Finances", group: "Finances", access: "finance" },
  { id: "staff", label: "Staff", group: "Owner tools", access: "owner" },
  { id: "policies", label: "Policies", group: "Owner tools", access: "owner", kind: "policy" },
  { id: "updates", label: "Website updates and backups", group: "Owner tools", access: "owner" },
];
const views = ["money", "projects", "end-of-term", "settings"];
const moneyPages = ["expense", "income", "correction", "check"];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Access = Pick<Session, "role" | "capabilities">;
// The ledger is limited to owners and staff with a finance duty. The server enforces this as well.
export const canOpen = (section: Section, { role, capabilities }: Access) =>
  !section.access ||
  role === "owner" ||
  (section.access === "finance" && (capabilities ?? []).length > 0);
export const sectionOf = (id: SectionId) => sections.find((section) => section.id === id)!;
export const sectionForKind = (kind: Kind) => sections.find((s) => s.kind === kind)!.id;
// Drafts open for writing. Everything else opens as a finished page first, with Edit one step away.
export const contentAt = (
  { id, kind, status }: Pick<Content, "id" | "kind" | "status">,
  review = status !== "draft",
): AdminLocation => ({
  section: sectionForKind(kind),
  id,
  ...(review && { step: "review" as const }),
});

// Anything unrecognised is dropped, so an old or mistyped link still opens a useful screen.
export function parseLocation(search: Record<string, unknown>): AdminLocation {
  const section = sections.find((item) => item.id === search["section"]);
  if (!section) return { section: "home" };
  const location: AdminLocation = { section: section.id };
  const { id, step, view, term, project, from } = search;
  const isId = (value: unknown): value is string => typeof value === "string" && uuid.test(value);
  // Page text and policies are written for a fixed page, which stands in for "new".
  const starts = fixedPages[section.kind!]?.map((page) => page.slug) ?? ["new"];
  if (section.kind || section.id === "staff")
    if (isId(id) || (typeof id === "string" && starts.includes(id))) location.id = id;
  if (section.kind && isId(id) && step === "review") location.step = "review";
  if (section.id === "finances") {
    if (typeof view === "string" && views.includes(view)) location.view = view as FinanceView;
    if (isId(term)) location.term = term;
    if (isId(project)) location.project = project;
    if (isId(from)) location.from = from;
    const pages =
      location.view === "money" ? moneyPages : location.view === "projects" ? ["new"] : [];
    if (typeof id === "string" && location.view && (pages.includes(id) || isId(id)))
      location.id = id;
  }
  return location;
}
export function toSearch({
  section,
  id,
  step,
  view,
  term,
  project,
  from,
}: AdminLocation): Record<string, string> {
  if (section === "home") return {};
  return {
    section,
    ...(id && { id }),
    ...(step && { step }),
    ...(view && { view }),
    ...(term && { term }),
    ...(project && { project }),
    ...(from && { from }),
  };
}
export function adminHref(location: AdminLocation) {
  const query = new URLSearchParams(toSearch(location)).toString();
  return query ? `/admin?${query}` : "/admin";
}

export function returnPlace(
  saved: string | null,
  currentSection: SectionId,
): AdminLocation | undefined {
  if (!saved || currentSection !== "home") return undefined;
  const to = parseLocation(Object.fromEntries(new URLSearchParams(saved)));
  return to.section === "home" ? undefined : to;
}
