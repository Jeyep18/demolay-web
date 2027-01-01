import { ApiError } from "../api-error.ts";
import type { Api, Content, Kind } from "../shared";
import {
  formKey,
  slugChoices,
  toForm,
  toPayload,
  words,
  type FixedPage,
  type StoryForm,
} from "./content-data.ts";

export type SaveStoryInput = {
  api: Api;
  kind: Kind;
  form: StoryForm;
  record: Content | null;
  page: FixedPage | undefined;
  ownSlug: boolean;
  lastSent: string;
  onSending: (key: string) => void;
};

export type SaveStoryResult =
  | { status: "saved"; record: Content; form: StoryForm }
  | { status: "address-taken"; message: string }
  | { status: "conflict" }
  | { status: "failed"; cause: unknown };

// The record that uses an address, if any. The list puts an exact address first.
async function holderOf(
  api: Api,
  kind: Kind,
  slug: string,
  ignoreId: string | undefined,
): Promise<Content | undefined> {
  const { items } = await api<{ items: Content[] }>(
    `/api/admin/content?kind=${kind}&q=${encodeURIComponent(slug)}&page=1`,
  );
  return items.find((item) => item.slug === slug && item.id !== ignoreId);
}

type AddressResolution =
  { found: true; slug: string; target: Content | null } | { found: false; message: string };

async function resolveAddress({
  api,
  kind,
  form,
  record,
  page,
  ownSlug,
  lastSent,
}: SaveStoryInput): Promise<AddressResolution> {
  if (form.slug === record?.slug) return { found: true, slug: form.slug, target: record };
  const choices = ownSlug ? [form.slug] : slugChoices(kind, form);
  for (const slug of choices) {
    const holder = await holderOf(api, kind, slug, record?.id);
    if (!holder) return { found: true, slug, target: record };
    // An earlier try was saved although its answer never arrived: continue with that draft.
    if (!record && lastSent && formKey(toForm(kind, holder)) === lastSent)
      return { found: true, slug, target: holder };
  }
  const { name, path } = words[kind];
  return {
    found: false,
    message: page
      ? "Someone has just written text for this page. Copy yours, then open theirs from the list."
      : path
        ? `Another ${name} already uses this address. Add something to tell them apart, such as the year.`
        : "There are already several records with this name. Add something to tell them apart.",
  };
}

async function recoverFromSaveError(
  { api, kind, record }: SaveStoryInput,
  sent: StoryForm,
  cause: unknown,
): Promise<SaveStoryResult> {
  const status = cause instanceof ApiError ? cause.status : 0;
  if (record && status === 409) {
    const latest = await api<Content>(
      `/api/admin/content/item?id=${encodeURIComponent(record.id)}`,
    ).catch(() => undefined);
    if (latest && formKey(toForm(kind, latest)) === formKey(sent))
      return { status: "saved", record: latest, form: { ...sent, slug: latest.slug } };
    return { status: "conflict" };
  }
  if (status === 400 && sent.slug !== record?.slug) {
    // Someone may have taken the address between the check and the save.
    const taken = await holderOf(api, kind, sent.slug, record?.id).catch(() => undefined);
    if (taken) {
      const { name, path } = words[kind];
      return {
        status: "address-taken",
        message: path
          ? `Another ${name} has just taken this address.`
          : "Someone has just saved a record with this name. Choose “Save” again.",
      };
    }
  }
  return { status: "failed", cause };
}

export async function saveStory(input: SaveStoryInput): Promise<SaveStoryResult> {
  let address: AddressResolution;
  try {
    address = await resolveAddress(input);
  } catch (cause) {
    return { status: "failed", cause };
  }
  if (!address.found) return { status: "address-taken", message: address.message };

  const { api, kind, form, record, onSending } = input;
  const now = address.slug === form.slug ? form : { ...form, slug: address.slug };
  const target = address.target;
  onSending(formKey(now));

  try {
    const result = await api<Content>("/api/admin/content", {
      ...(target && { id: target.id, expectedVersion: target.version }),
      kind,
      slug: now.slug,
      title: now.title.trim(),
      payload: toPayload(kind, now, record?.was_published === true),
      mediaIds: now.mediaIds,
    });
    return { status: "saved", record: result, form: { ...now, slug: result.slug } };
  } catch (cause) {
    return recoverFromSaveError(input, now, cause);
  }
}
