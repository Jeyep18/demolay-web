// Phase 5 finance routes for the Neon admin Worker. Each handler runs after requireStaff; the fin.*
// functions in db/migrations/0009 decide who may act and the 0005 triggers keep the ledger consistent.
import { z } from "zod";
import type { MediaStore } from "./content-api.ts";
import { HttpError, boundedJson, json, limitedBody, secureHeaders } from "./http.ts";
import type { StaffRoute } from "./staff-auth.ts";

const MAX_RECEIPT = 10 * 1024 * 1024;
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const centavos = z.number().int().min(0).max(9_000_000_000_000);
const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => text(max).nullable().optional();

type Call = (fn: string, ...args: unknown[]) => Promise<unknown>;
type Action = (input: unknown, token: string, call: Call) => Promise<unknown>;
const action =
  <T extends z.ZodTypeAny>(
    schema: T,
    run: (body: z.infer<T>, token: string, call: Call) => Promise<unknown>,
  ): Action =>
  (input, token, call) =>
    run(schema.parse(input), token, call);

const actions: Record<string, Action> = {
  "/api/admin/finance/account": action(
    z
      .object({
        id: uuid.nullable().optional(),
        name: text(100),
        kind: z.enum(["e_wallet", "cash", "bank"]),
        active: z.boolean(),
      })
      .strict(),
    (b, t, call) => call("fin.save_account", t, b.id ?? null, b.name, b.kind, b.active),
  ),
  "/api/admin/finance/term": action(
    z
      .object({ label: text(100), startsOn: day, openingCentavos: centavos.nullable().optional() })
      .strict(),
    (b, t, call) => call("fin.open_term", t, b.label, b.startsOn, b.openingCentavos ?? null),
  ),
  "/api/admin/finance/project": action(
    z
      .object({
        id: uuid.nullable().optional(),
        termId: uuid,
        title: text(200),
        eventContentId: uuid.nullable().optional(),
        publicAttribution: optional(200),
      })
      .strict(),
    (b, t, call) =>
      call(
        "fin.save_project",
        t,
        b.id ?? null,
        b.termId,
        b.title,
        b.eventContentId ?? null,
        b.publicAttribution ?? null,
      ),
  ),
  "/api/admin/finance/project/approve-attribution": action(
    z.object({ projectId: uuid }).strict(),
    async (b, t, call) => {
      await call("fin.approve_attribution", t, b.projectId);
      return { success: true };
    },
  ),
  "/api/admin/finance/budget": action(
    z.object({ projectId: uuid, amountCentavos: centavos, reason: text(1000) }).strict(),
    async (b, t, call) => {
      await call("fin.propose_budget", t, b.projectId, b.amountCentavos, b.reason);
      return { success: true };
    },
  ),
  "/api/admin/finance/budget/approve": action(
    z.object({ projectId: uuid, reason: text(1000) }).strict(),
    async (b, t, call) => {
      await call("fin.approve_budget", t, b.projectId, b.reason);
      return { success: true };
    },
  ),
  "/api/admin/finance/entry": action(
    z
      .object({
        idempotencyKey: z.string().min(16).max(100),
        kind: z.enum([
          "sponsor",
          "fundraising",
          "dues",
          "donation",
          "other_income",
          "expense",
          "refund",
          "reversal",
          "adjustment",
        ]),
        entryDate: day,
        amountCentavos: centavos.min(1),
        description: text(300),
        category: optional(100),
        accountId: uuid.nullable().optional(),
        projectId: uuid.nullable().optional(),
        relatedEntryId: uuid.nullable().optional(),
        direction: z.enum(["in", "out"]).nullable().optional(),
        reason: optional(1000),
      })
      .strict(),
    (b, t, call) =>
      call(
        "fin.record_entry",
        t,
        b.idempotencyKey,
        b.kind,
        b.entryDate,
        b.amountCentavos,
        b.description,
        b.category ?? null,
        b.accountId ?? null,
        b.projectId ?? null,
        b.relatedEntryId ?? null,
        b.direction ?? null,
        b.reason ?? null,
      ),
  ),
  "/api/admin/finance/entry/review": action(
    z
      .object({
        entryId: uuid,
        decision: z.enum(["verified", "rejected"]),
        reason: optional(1000),
      })
      .strict(),
    async (b, t, call) => {
      await call("fin.review_entry", t, b.entryId, b.decision, b.reason ?? null);
      return { success: true };
    },
  ),
  // ---- Phase 5b ----
  "/api/admin/finance/reconciliation": action(
    z
      .object({
        termId: uuid,
        accountId: uuid.nullable().optional(),
        asOf: day,
        statementCentavos: centavos,
        note: optional(1000),
      })
      .strict(),
    (b, t, call) =>
      call(
        "fin.record_reconciliation",
        t,
        b.termId,
        b.accountId ?? null,
        b.asOf,
        b.statementCentavos,
        b.note ?? null,
      ),
  ),
  "/api/admin/finance/reconciliation/review": action(
    z.object({ id: uuid }).strict(),
    async (b, t, call) => {
      await call("fin.review_reconciliation", t, b.id);
      return { success: true };
    },
  ),
  "/api/admin/finance/term/close": action(
    z.object({ termId: uuid, endsOn: day }).strict(),
    (b, t, call) => call("fin.close_term", t, b.termId, b.endsOn),
  ),
  "/api/admin/finance/report": action(
    z.object({ termId: uuid, reason: optional(1000) }).strict(),
    (b, t, call) => call("fin.prepare_report", t, b.termId, b.reason ?? null),
  ),
  "/api/admin/finance/report/approve": action(
    z.object({ reportId: uuid }).strict(),
    async (b, t, call) => {
      await call("fin.approve_report", t, b.reportId);
      return { success: true };
    },
  ),
  "/api/admin/finance/report/withdraw": action(
    z.object({ reportId: uuid, reason: text(1000) }).strict(),
    async (b, t, call) => {
      await call("fin.withdraw_report", t, b.reportId, b.reason);
      return { success: true };
    },
  ),
  "/api/admin/finance/policy": action(
    z.object({ independentReview: z.boolean() }).strict(),
    async (b, t, call) => {
      await call("fin.set_independent_review", t, b.independentReview);
      return { success: true };
    },
  ),
};

// Receipt type comes from the file contents, never from its name or declared type.
export function receiptType(data: Uint8Array): string | undefined {
  const starts = (...bytes: number[]) => bytes.every((b, i) => data[i] === b);
  const ascii = (at: number, value: string) =>
    String.fromCharCode(...data.subarray(at, at + value.length)) === value;
  if (ascii(0, "%PDF-")) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  return undefined;
}

export function financeRoutes(env: { MEDIA?: MediaStore }): StaffRoute[] {
  return [
    async ({ path, method, request, token, call }) => {
      if (!path.startsWith("/api/admin/finance")) return undefined;
      const url = new URL(request.url);
      if (method === "GET") {
        if (path === "/api/admin/finance")
          return json(
            await call(
              "fin.overview",
              token,
              url.searchParams.get("term") ? uuid.parse(url.searchParams.get("term")) : null,
            ),
          );
        if (path === "/api/admin/finance/receipt") {
          const media = storage();
          const found = (await call(
            "fin.receipt_object",
            token,
            uuid.parse(url.searchParams.get("id")),
          )) as {
            key: string;
            content_type: string;
          };
          const receipt = await media.get(found.key, "stream");
          if (!receipt) throw new HttpError(404, "Receipt not found.");
          // Always a download: a PDF must never render as a page on the admin origin.
          return new Response(receipt, {
            headers: {
              ...secureHeaders,
              "Content-Type": found.content_type,
              "Content-Disposition": "attachment; filename=receipt",
              "Content-Security-Policy": "sandbox",
            },
          });
        }
        return undefined;
      }
      if (path === "/api/admin/finance/receipt")
        return json(await uploadReceipt(request, token, call));
      const run = actions[path];
      return run ? json(await run(await boundedJson(request), token, call)) : undefined;
    },
  ];

  function storage() {
    if (!env.MEDIA)
      throw new HttpError(503, "Receipt storage is not configured. Contact the site owner.", {
        operation: "receipt_storage_setup",
      });
    return env.MEDIA;
  }

  async function uploadReceipt(
    request: Request,
    token: string,
    call: (fn: string, ...args: unknown[]) => Promise<unknown>,
  ) {
    const media = storage();
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data"))
      throw new HttpError(415, "Send the receipt as a form upload.");
    const body = await limitedBody(request, MAX_RECEIPT + 16 * 1024);
    let form: FormData;
    try {
      form = await new Response(body as BodyInit, { headers: { "content-type": type } }).formData();
    } catch {
      throw new HttpError(400, "The upload could not be read. Try again.");
    }
    const file = form.get("file");
    const entryId = uuid.safeParse(form.get("entryId"));
    if ([...form.keys()].length !== 2 || !(file instanceof File) || !entryId.success)
      throw new HttpError(400, "Choose a receipt file for an entry.");
    const data = new Uint8Array(await file.arrayBuffer());
    const contentType = receiptType(data);
    if (!data.length || data.length > MAX_RECEIPT || !contentType)
      throw new HttpError(400, "Receipts must be PDF, JPEG, PNG or WebP files of at most 10 MiB.");
    await call("fin.begin_receipt_upload", token, data.length);
    const id = crypto.randomUUID();
    const key = `receipts/${id}`;
    const sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("");
    await media.put(key, data);
    try {
      return await call(
        "fin.register_receipt",
        token,
        id,
        entryId.data,
        contentType,
        sha256,
        data.length,
      );
    } catch (error) {
      await media.delete(key).catch(() => {});
      throw error;
    }
  }
}
