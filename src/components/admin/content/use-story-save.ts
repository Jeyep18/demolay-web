import { useEffect, useRef, useState } from "react";
import { errorMessage, type Api, type Content, type Kind } from "../shared";
import { checkForm, words, type FixedPage, type FormError } from "./content-data.ts";
import { saveStory } from "./story-save.ts";
import type { StoryState } from "./use-story-form.ts";

export function useStorySave({
  api,
  kind,
  record,
  page,
  story,
  saved,
}: {
  api: Api;
  kind: Kind;
  record: Content | null;
  page: FixedPage | undefined;
  story: StoryState;
  saved: (record: Content, review: boolean) => void;
}) {
  const { form, ownSlug } = story;
  const [busy, setBusy] = useState<"" | "save" | "review">("");
  const [failure, setFailure] = useState("");
  const [conflict, setConflict] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  // What was last sent, to recognise a save whose answer got lost on the way back.
  const sent = useRef("");
  // Where to show that the address is taken, for records whose address is never on screen.
  const addressField = words[kind].path ? "slug" : page ? "body" : "title";

  function show(found: FormError[]) {
    story.showErrors(found);
    requestAnimationFrame(() => summary.current?.focus());
  }
  useEffect(() => {
    if (failure || conflict) summary.current?.focus();
  }, [failure, conflict]);

  async function save(review: boolean) {
    setFailure("");
    setConflict(false);
    story.setJustSaved(false);
    const found = checkForm(kind, form);
    if (found.length) return show(found);
    story.showErrors([]);
    if (record && !story.dirty) {
      story.setJustSaved(true);
      return saved(record, review);
    }
    setBusy(review ? "review" : "save");
    try {
      const outcome = await saveStory({
        api,
        kind,
        form,
        record,
        page,
        ownSlug,
        lastSent: sent.current,
        onSending: (key) => {
          sent.current = key;
        },
      });
      if (outcome.status === "saved") {
        sent.current = "";
        // Same keys as before, so nothing on screen jumps while the saved text replaces the typed one.
        story.markSaved(outcome.form);
        saved(outcome.record, review);
      } else if (outcome.status === "address-taken") {
        show([{ field: addressField, message: outcome.message }]);
      } else if (outcome.status === "conflict") {
        setConflict(true);
      } else {
        setFailure(errorMessage(outcome.cause));
      }
    } finally {
      setBusy("");
    }
  }

  return { busy, failure, conflict, summary, save };
}
