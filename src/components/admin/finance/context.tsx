import { createContext, useContext, type ReactNode } from "react";
import type { AdminLocation } from "../admin-url.ts";
import { AdminLink } from "../navigation";
import type { Api } from "../shared";
import type { Overview, Term } from "./finance-data.ts";

export type Step = {
  do: () => Promise<unknown>;
  // Said when this step fails after earlier ones succeeded, so nobody repeats a saved record.
  failed?: string;
};
export type Outcome = "done" | "partial" | "failed";
export type Message = { text: string; next?: { label: string; to: AdminLocation } };
export type Counts = { date: string; amounts: Record<string, string>; note: string };
export type Finance = {
  api: Api;
  overview: Overview;
  term: Term | undefined;
  openTerm: Term | undefined;
  owner: boolean;
  canRecord: boolean;
  canConfirm: boolean;
  // One person may record and confirm: they hold both duties and a second person is not required.
  solo: boolean;
  // Nobody confirms their own record while a second person is required.
  blocked: (mine: boolean | null) => boolean;
  busy: boolean;
  run: (steps: Step[], done: () => string | Message) => Promise<Outcome>;
  // Moves on after a save and keeps the result message on screen.
  finish: (to: AdminLocation) => void;
  counts: Counts;
  setCounts: (counts: Counts) => void;
};
export const FinanceContext = createContext<Finance | null>(null);
export function useFinance() {
  const finance = useContext(FinanceContext);
  if (!finance) throw new Error("Finance screens need the finance context.");
  return finance;
}

export const financeAt = (location: Omit<AdminLocation, "section">): AdminLocation => ({
  section: "finances",
  ...location,
});

export { BackLink } from "../navigation";
