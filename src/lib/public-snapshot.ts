import { z } from "zod";
import {
  contentKindSchema,
  payloadSchemas,
  financePayloadSchema,
  financeReportSchema,
  slugSchema,
} from "./cms-schema.ts";
import { reportSlug } from "./report-period.ts";
import type { Article, EventItem, Photo, TimelineEntry } from "../data/public-content";

const recordSchema = z
  .object({
    id: z.string().uuid(),
    kind: contentKindSchema,
    slug: slugSchema,
    title: z.string().max(200),
    payload: z.unknown(),
    media_ids: z.array(z.string().uuid()).max(20),
  })
  .strict();
const mediaSchema = z
  .object({
    id: z.string().uuid(),
    alt: z.string().min(1).max(500),
    caption: z.string().max(1000),
    width: z.number().int().positive().max(20000),
    height: z.number().int().positive().max(20000),
    public_path: z.string().regex(/^[0-9a-f-]{36}\.webp$/i),
  })
  .strict();
// The public snapshot (pub.public_snapshot() on Neon). Supabase exports the legacy form, which
// src/lib/legacy.ts converts before it is read.
export const snapshotSchema = z
  .object({
    revision: z.union([z.string(), z.number()]).nullable(),
    content: z.array(recordSchema),
    media: z.array(mediaSchema),
    finance: z.array(financeReportSchema),
  })
  .strict();
export const legacySnapshotSchema = snapshotSchema.extend({
  finance: z.array(financePayloadSchema),
});
export type PublicSnapshot = z.infer<typeof snapshotSchema>;
export type FinanceReport = z.infer<typeof financeReportSchema>["payload"] & {
  slug: string;
  label: string;
  basis: z.infer<typeof financeReportSchema>["basis"];
};

export function readPublicSnapshot(input: unknown, storageOrigin = "") {
  const data = snapshotSchema.parse(input);
  const origin = storageOrigin ? new URL(storageOrigin).origin : "";
  if (origin && (!origin.startsWith("https://") || !origin.endsWith(".supabase.co")))
    throw new Error("Approved media requires a Supabase HTTPS origin.");
  const photos: Photo[] = data.media.map((m) => ({
    src: origin
      ? `${origin}/storage/v1/object/public/cms-public/${m.public_path}`
      : `/images/cms/${m.public_path}`,
    alt: m.alt,
    caption: m.caption,
    width: m.width,
    height: m.height,
  }));
  const indices = new Map(data.media.map((m, i) => [m.id, i]));
  const events: EventItem[] = [];
  const articles: Article[] = [];
  const history: TimelineEntry[] = [];
  const leaders: {
    name: string;
    term: string;
    eventSlug: string;
    summary: string;
    lesson: string;
    photoIndices: number[];
  }[] = [];
  const settings: Record<string, { title: string; body: string[] }> = {};
  const policies: Record<string, { title: string; body: string[] }> = {};
  for (const record of data.content) {
    const photoIndices = record.media_ids.map((id) => {
      const index = indices.get(id);
      if (index === undefined) throw new Error("A published photo is missing from the snapshot.");
      return index;
    });
    if (record.kind === "event")
      events.push({
        ...payloadSchemas.event.parse(record.payload),
        slug: record.slug,
        title: record.title,
        photoIndices,
      });
    if (record.kind === "article")
      articles.push({
        ...payloadSchemas.article.parse(record.payload),
        slug: record.slug,
        title: record.title,
        image: photoIndices.length ? photos[photoIndices[0]!]!.src : "/images/chapter-seal.webp",
      });
    if (record.kind === "history")
      history.push({ ...payloadSchemas.history.parse(record.payload), title: record.title });
    if (record.kind === "officer")
      leaders.push({ ...payloadSchemas.officer.parse(record.payload), photoIndices });
    if (record.kind === "settings")
      settings[record.slug] = {
        title: record.title,
        ...payloadSchemas.settings.parse(record.payload),
      };
    if (record.kind === "policy")
      policies[record.slug] = {
        title: record.title,
        ...payloadSchemas.policy.parse(record.payload),
      };
  }
  const reports: FinanceReport[] = data.finance
    .map((r) => ({ ...r.payload, slug: reportSlug(r.label), label: r.label, basis: r.basis }))
    .sort((x, y) => x.term.starts_on.localeCompare(y.term.starts_on));
  if (new Set(reports.map((r) => r.slug)).size !== reports.length)
    throw new Error("Two published reports share a term label.");
  return {
    events,
    articles,
    photos,
    history,
    leaders,
    settings,
    policies,
    reports,
    revision: data.revision,
  };
}
