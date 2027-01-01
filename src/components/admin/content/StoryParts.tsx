import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Field, TextField } from "../shared";
import { maxParts, newPart, type Part } from "./content-data.ts";
import { blankLine } from "./ParagraphsField";
import type { StoryState } from "./use-story-form.ts";

export function StoryParts({ story, canAdd }: { story: StoryState; canAdd: boolean }) {
  const { parts } = story.form;
  return (
    <>
      {parts.map((part, index) => (
        <StoryPart key={part.key} story={story} part={part} index={index} />
      ))}
      {canAdd && parts.length < maxParts && (
        <Button
          type="button"
          id="add-part"
          variant="outline"
          onClick={() => {
            const part = newPart();
            story.change((old) => ({ ...old, parts: [...old.parts, part] }));
            requestAnimationFrame(() =>
              document.getElementById(`f-part-${part.key}-title`)?.focus(),
            );
          }}
        >
          <Plus aria-hidden="true" />
          Add another part
        </Button>
      )}
    </>
  );
}

function StoryPart({ story, part, index }: { story: StoryState; part: Part; index: number }) {
  const titleField = `part-${part.key}-title`;
  const textField = `part-${part.key}-text`;
  const edit = (next: Partial<Part>, field: string) =>
    story.change(
      (old) => ({
        ...old,
        parts: old.parts.map((p) => (p.key === part.key ? { ...p, ...next } : p)),
      }),
      field,
    );
  function remove() {
    const title = part.title.trim();
    if ((title || part.text.trim()) && !window.confirm(`Remove “${title || "this part"}”?`)) return;
    story.change(
      (old) => ({ ...old, parts: old.parts.filter((p) => p.key !== part.key) }),
      titleField,
      textField,
    );
    document.getElementById("add-part")?.focus();
  }
  return (
    <div className={index ? "admin-part" : undefined} role="group" aria-label={`Part ${index + 1}`}>
      <TextField
        label="Heading"
        maxLength={200}
        value={part.title}
        onChange={(title) => edit({ title }, titleField)}
        {...(!index && { hint: "For example: What happened." })}
        {...story.field(titleField)}
      />
      <Field label="Text" {...(!index && { hint: blankLine })} {...story.field(textField)}>
        {(id, state) => (
          <Textarea
            id={id}
            {...state}
            rows={8}
            value={part.text}
            onChange={(event) => edit({ text: event.target.value }, textField)}
          />
        )}
      </Field>
      {story.form.parts.length > 1 && (
        <Button type="button" variant="outline" onClick={remove}>
          Remove this part
        </Button>
      )}
    </div>
  );
}
