import { Button } from "@/components/ui/button";
import { TextField, type Kind } from "../shared";
import { words, type FixedPage } from "./content-data.ts";
import type { StoryState } from "./use-story-form.ts";

export function StoryTitle({
  kind,
  page,
  story,
}: {
  kind: Kind;
  page: FixedPage | undefined;
  story: StoryState;
}) {
  const { path } = words[kind];
  return (
    <>
      {(!page || page.heading) && (
        <TextField
          label={page ? "Heading" : kind === "officer" ? "Name" : "Title"}
          required
          maxLength={200}
          value={story.form.title}
          onChange={(title) => story.change((old) => ({ ...old, title }), "title", "slug")}
          {...(page?.heading && { hint: page.heading })}
          {...story.field("title")}
        />
      )}
      {path && <WebAddress name={words[kind].name} path={path} story={story} />}
    </>
  );
}

function WebAddress({ name, path, story }: { name: string; path: string; story: StoryState }) {
  const { form, locked } = story;
  if (story.editSlug && !locked)
    return (
      <TextField
        label="Web address"
        required
        maxLength={100}
        value={form.slug}
        onChange={story.typeAddress}
        hint={`The last part of the page’s address, after ${path}. It cannot change once the ${name} is approved.`}
        {...story.field("slug")}
      />
    );
  if (!form.title.trim() && !locked) return null;
  return (
    <p className="admin-address">
      <span>
        Web address: {path}
        {form.slug}
      </span>
      {locked ? (
        <small>Fixed, so links to this page keep working.</small>
      ) : (
        <Button
          type="button"
          variant="link"
          onClick={() => {
            story.setEditSlug(true);
            requestAnimationFrame(() => document.getElementById("f-slug")?.focus());
          }}
        >
          Edit web address
        </Button>
      )}
    </p>
  );
}
