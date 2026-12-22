import { z } from "zod";

const text = (max = 5000) =>
  z
    .string()
    .trim()
    .max(max)
    .refine(
      // eslint-disable-next-line no-control-regex -- Reject controls at the input boundary, allowing newlines and tabs.
      (s) => !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s),
      "Use plain text without HTML or control characters.",
    );
const required = (max = 200) => text(max).refine(Boolean, "This field is required.");
const paragraphs = z.array(required(5000)).min(1).max(80);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const date = new Date(`${s}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s;
  }, "Choose a valid date.");
const money = z.number().int().min(0).max(9_000_000_000_000);
export const slugSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const contentKindSchema = z.enum([
  "event",
  "article",
  "history",
  "officer",
  "settings",
  "policy",
]);
export type ContentKind = z.infer<typeof contentKindSchema>;
// An event's term comes from its date; officers carry a plain-text term label (Phase 6, owner decision).
export const payloadSchemas = {
  event: z
    .object({
      iso: day,
      time: required(80),
      place: required(300),
      state: z.enum(["planned", "completed"]),
      host: required(),
      lead: required(),
      summary: required(1500),
      sections: z
        .array(z.object({ id: slugSchema, title: required(), paragraphs }).strict())
        .max(20),
    })
    .strict(),
  article: z
    .object({ date: day, kicker: required(), excerpt: required(1500), body: paragraphs })
    .strict(),
  history: z
    .object({
      year: required(20),
      label: required(),
      snippet: required(1500),
      body: z.array(required(5000)).max(80),
    })
    .strict(),
  officer: z
    .object({
      name: required(),
      eventSlug: slugSchema,
      summary: required(5000),
      lesson: required(5000),
      term: required(100),
    })
    .strict(),
  settings: z.object({ body: paragraphs }).strict(),
  policy: z.object({ body: paragraphs }).strict(),
};
export const saveContentSchema = z
  .object({
    id: z.string().uuid().optional(),
    kind: contentKindSchema,
    slug: slugSchema,
    title: required(),
    payload: z.unknown(),
    mediaIds: z.array(z.string().uuid()).max(20).default([]),
    expectedVersion: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((record, ctx) => {
    const parsed = payloadSchemas[record.kind].safeParse(record.payload);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ ...issue, path: ["payload", ...issue.path] });
    if (record.id && !record.expectedVersion)
      ctx.addIssue({
        code: "custom",
        path: ["expectedVersion"],
        message: "Reload this draft before saving.",
      });
    if (new Set(record.mediaIds).size !== record.mediaIds.length)
      ctx.addIssue({ code: "custom", path: ["mediaIds"], message: "Choose each photo once." });
  });
export const actionSchema = z
  .object({
    id: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    action: z.enum(["submit", "publish", "archive"]),
    reason: text(1000).default(""),
  })
  .strict()
  .refine(
    (a) => a.action === "submit" || a.reason.length >= 5,
    "Explain this publication or archive action in at least five characters.",
  );
// Published finance report (Phase 6): the snapshot fin.report_payload builds from verified entries.
// Imported historical reports have the same shape.
const line = z
  .object({
    date: day,
    kind: z.string().regex(/^[a-z_]{1,40}$/),
    description: required(300),
    category: required(100).nullable(),
    amount_centavos: money,
    project_id: z.string().min(1).max(100).nullable(),
  })
  .strict();
export const reportPayloadSchema = z
  .object({
    term: z.object({ label: required(100), starts_on: day, ends_on: day.nullable() }).strict(),
    // Set only while the term is open: the date a progress report was prepared.
    as_of: day.optional(),
    totals: z.object({ opening: money, income: money, expenses: money, closing: money }).strict(),
    projects: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            title: required(),
            attribution: required().nullable(),
            approved_budget_centavos: money.nullable(),
            net_spent_centavos: z.number().int().min(-9_000_000_000_000).max(9_000_000_000_000),
            event: z
              .object({
                id: z.string().min(1).max(100),
                slug: slugSchema,
                title: required(),
                date: day,
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(100),
    income: z.array(line).max(2000),
    expenses: z.array(line).max(2000),
  })
  .strict()
  .refine(
    (r) => r.totals.closing === r.totals.opening + r.totals.income - r.totals.expenses,
    "Report totals do not reconcile.",
  )
  .refine(
    (r) => (r.term.ends_on === null) === (r.as_of !== undefined),
    "Only a term in progress has no end date.",
  );
export const financeReportSchema = z
  .object({
    id: z.string().min(1).max(100),
    label: required(100),
    basis: z.enum(["verified_ledger", "imported_historical"]),
    version: z.number().int().positive(),
    payload: reportPayloadSchema,
    approved_at: z.string().max(40).nullable(),
  })
  .strict();
export const staffSchema = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((s) => s.toLowerCase()),
    role: z.enum(["owner", "editor"]),
    active: z.boolean(),
  })
  .strict();

export function pesosToCentavos(input: string): number {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(input))
    throw new Error("Enter pesos with up to two decimal places.");
  const [whole, fraction = ""] = input.split(".");
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return money.parse(amount);
}
