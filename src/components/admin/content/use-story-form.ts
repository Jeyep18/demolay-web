import { useState } from "react";
import type { Content, Kind } from "../shared";
import {
  formKey,
  slugChoices,
  startForm,
  withAddress,
  type FixedPage,
  type FormError,
  type StoryForm,
} from "./content-data.ts";

export function useStoryForm(kind: Kind, record: Content | null, page: FixedPage | undefined) {
  const locked = record?.was_published === true;
  const [form, setForm] = useState(() => startForm(kind, record, page));
  const [base, setBase] = useState(form);
  const [errors, setErrors] = useState<FormError[]>([]);
  // The address follows the title until someone writes their own or the record is approved.
  const [ownSlug, setOwnSlug] = useState(
    () => !!record && (locked || !slugChoices(kind, form).includes(form.slug)),
  );
  const [editSlug, setEditSlug] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const clearErrors = (fields: string[]) =>
    setErrors((old) => old.filter((e) => !fields.includes(e.field)));
  const change = (update: (old: StoryForm) => StoryForm, ...fields: string[]) => {
    setJustSaved(false);
    clearErrors(fields);
    setForm((old) => withAddress(kind, update(old), ownSlug));
  };

  return {
    form,
    base,
    errors,
    locked,
    ownSlug,
    editSlug,
    setEditSlug,
    justSaved,
    setJustSaved,
    dirty: formKey(form) !== formKey(base),
    change,
    setValue: (field: string) => (value: string) =>
      change((old) => ({ ...old, values: { ...old.values, [field]: value } }), field, "slug"),
    typeAddress: (value: string) => {
      setOwnSlug(true);
      setJustSaved(false);
      clearErrors(["slug"]);
      setForm((old) => ({ ...old, slug: value.toLowerCase().replace(/\s+/g, "-") }));
    },
    field: (key: string) => ({
      id: `f-${key}`,
      error: errors.find((e) => e.field === key)?.message,
    }),
    showErrors: (found: FormError[]) => {
      setErrors(found);
      if (found.some((e) => e.field === "slug")) setEditSlug(true);
    },
    markSaved: (next: StoryForm) => {
      setForm(next);
      setBase(next);
      setJustSaved(true);
    },
  };
}
export type StoryState = ReturnType<typeof useStoryForm>;
