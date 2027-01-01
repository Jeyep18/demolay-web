import { useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Images, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { moveSelectedImage } from "../media-order.ts";
import {
  Field,
  Notice,
  RemoteState,
  TextField,
  itemsOf,
  useRemote,
  useReturnFocus,
} from "../shared";
import type { Api, Media } from "../shared";
import { focusFirstError } from "../focus-first-error.ts";
import { maxPhotos } from "./content-data.ts";
import {
  photoHint,
  preparePhoto,
  photoTypes,
  photoUrl,
  uploadError,
  uploadPhoto,
  type ReadyPhoto,
} from "./photo-upload.ts";

// Each thumbnail is one request and the server allows 120 a minute, so the library opens in groups.
export const group = 12;
export const nameOf = (image: Media | undefined) => image?.caption || image?.alt || "Photo";

export function PhotoPicker({
  api,
  selected,
  onChange,
  onTyping,
  error,
  cover = true,
}: {
  api: Api;
  selected: string[];
  onChange: (ids: string[]) => void;
  // True while the upload window holds something that would be lost by leaving the page.
  onTyping: (typing: boolean) => void;
  error?: string | undefined;
  // Whether the first photo leads the page.
  cover?: boolean;
}) {
  const media = useRemote<Media[] | { items: Media[] }>(api, "/api/admin/media");
  const [added, setAdded] = useState<Media[]>([]);
  const [open, setOpen] = useState<"upload" | "library">();
  const [said, setSaid] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const library = media.data
    ? [
        ...added,
        ...itemsOf(media.data).filter((image) => !added.some((mine) => mine.id === image.id)),
      ]
    : added;
  const full = selected.length >= maxPhotos;

  function move(index: number, direction: -1 | 1) {
    onChange(moveSelectedImage(selected, index, direction));
    setSaid(`Moved to position ${index + direction + 1} of ${selected.length}.`);
    // The pressed button moved with its photo; keep the focus on it, or on its pair at either end.
    requestAnimationFrame(() => {
      const row = list.current?.children[index + direction];
      const [up, down] = row?.querySelectorAll("button") ?? [];
      const wanted = direction < 0 ? up : down;
      (wanted?.disabled ? (direction < 0 ? down : up) : wanted)?.focus();
    });
  }
  return (
    <div>
      <div id="f-photos" tabIndex={-1}>
        {error && <p className="admin-field-error">{error}</p>}
      </div>
      {selected.length === 0 ? (
        <p className="admin-help">Optional.{cover && " The first photo becomes the cover."}</p>
      ) : (
        <ul className="admin-photos" ref={list} aria-label="Photos in order">
          {selected.map((id, index) => {
            const image = library.find((item) => item.id === id);
            const name = nameOf(image);
            return (
              <li key={id}>
                <img src={photoUrl(id)} alt="" width={96} height={72} />
                <span>
                  {cover && index === 0 && <strong>Cover</strong>}
                  {name}
                </span>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={index === 0}
                    aria-label={`Move earlier: ${name}`}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    disabled={index === selected.length - 1}
                    aria-label={`Move later: ${name}`}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={`Remove from this page: ${name}`}
                    onClick={() => {
                      onChange(selected.filter((item) => item !== id));
                      setSaid(`${name} removed. It is still in the photo library.`);
                      document.getElementById("photo-upload")?.focus();
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div className="admin-actions">
        <Button
          type="button"
          id="photo-upload"
          variant="outline"
          disabled={full}
          onClick={() => setOpen("upload")}
        >
          <ImagePlus aria-hidden="true" />
          Upload a photo
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={full}
          onClick={() => {
            if (media.error) media.reload();
            setOpen("library");
          }}
        >
          <Images aria-hidden="true" />
          Choose from library
        </Button>
      </div>
      {full && (
        <p className="admin-help">This page has the most photos it can hold ({maxPhotos}).</p>
      )}
      {open === "upload" && (
        <UploadDialog
          api={api}
          onTyping={onTyping}
          close={() => setOpen(undefined)}
          uploaded={(image) => {
            setAdded((old) => [image, ...old]);
            onChange([...selected, image.id]);
            setSaid("Photo uploaded and added.");
          }}
        />
      )}
      {open === "library" && (
        <LibraryDialog
          remote={media}
          library={library}
          selected={selected}
          onChange={onChange}
          close={() => setOpen(undefined)}
        />
      )}
    </div>
  );
}

function LibraryDialog({
  remote,
  library,
  selected,
  onChange,
  close,
}: {
  remote: { loading: boolean; error: string; reload: () => void };
  library: Media[];
  selected: string[];
  onChange: (ids: string[]) => void;
  close: () => void;
}) {
  const focus = useReturnFocus();
  const [shown, setShown] = useState(group);
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const found = library.filter((image) =>
    `${image.caption} ${image.alt}`.toLowerCase().includes(wanted),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent {...focus} className="admin-app admin-dialog admin-dialog-wide">
        <DialogTitle>Choose photos</DialogTitle>
        <DialogDescription>
          {selected.length} chosen. They appear in the order you tick them.
        </DialogDescription>
        <RemoteState {...remote} retry={remote.reload} />
        {library.length > group && (
          <Field label="Search photos">
            {(id) => (
              <Input
                id={id}
                type="search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setShown(group);
                }}
              />
            )}
          </Field>
        )}
        {!remote.loading && !remote.error && found.length === 0 && (
          <p>{library.length ? "No photo matches that search." : "No photos uploaded yet."}</p>
        )}
        <div className="admin-image-grid">
          {found.slice(0, shown).map((image) => {
            const checked = selected.includes(image.id);
            return (
              <label className="admin-image-option" key={image.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && selected.length >= maxPhotos}
                  onChange={() =>
                    onChange(
                      checked ? selected.filter((id) => id !== image.id) : [...selected, image.id],
                    )
                  }
                />
                <img src={photoUrl(image.id)} alt={image.alt} loading="lazy" />
                <span>{nameOf(image)}</span>
              </label>
            );
          })}
        </div>
        <div className="admin-actions">
          <Button type="button" onClick={close}>
            Done
          </Button>
          {found.length > shown && (
            <Button type="button" variant="outline" onClick={() => setShown(shown + group)}>
              Show {Math.min(group, found.length - shown)} more
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function UploadDialog({
  api,
  note = "It stays private until this page is approved.",
  action = "Upload and add",
  uploaded,
  close,
  onTyping,
}: {
  api: Api;
  note?: string;
  action?: string;
  uploaded: (image: Media) => void;
  close: () => void;
  onTyping: (typing: boolean) => void;
}) {
  const focus = useReturnFocus();
  const [file, setFile] = useState<File>();
  const [alt, setAlt] = useState("");
  const [caption, setCaption] = useState("");
  const [rights, setRights] = useState(false);
  const [errors, setErrors] = useState<{
    file?: string | undefined;
    alt?: string;
    caption?: string;
    rights?: string;
  }>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const [shrunk, setShrunk] = useState(false);
  // The photo being checked or made smaller. Choosing another one replaces it.
  const ready = useRef<Promise<ReadyPhoto>>(undefined);
  const typed = !!file || !!alt || !!caption || rights;
  const typing = (now: boolean) => onTyping(now);
  function leave() {
    if (busy || (typed && !window.confirm("Close without uploading this photo?"))) return;
    typing(false);
    close();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // React passes this event on to the page's own form, which must not save now.
    event.stopPropagation();
    const form = event.currentTarget;
    const markup = "Remove < and > from this text.";
    setFailure("");
    setBusy(true);
    const photo = (await ready.current) ?? { problem: "Choose a photo." };
    const found = {
      ...("problem" in photo && { file: photo.problem }),
      ...(!alt.trim()
        ? { alt: "Describe what the photo shows." }
        : /[<>]/.test(alt) && { alt: markup }),
      ...(/[<>]/.test(caption) && { caption: markup }),
      ...(!rights && { rights: "Confirm the permission first. Without it, do not use the photo." }),
    };
    setErrors(found);
    if ("problem" in photo || Object.keys(found).length > 0) {
      setBusy(false);
      return focusFirstError(form);
    }
    try {
      const image = await uploadPhoto(api, { file: photo.file, alt, caption, rights });
      typing(false);
      uploaded(image);
      close();
    } catch (cause) {
      setFailure(uploadError(cause));
      setBusy(false);
    }
  }
  const change =
    <T,>(set: (value: T) => void, field: keyof typeof errors) =>
    (value: T) => {
      set(value);
      typing(true);
      setErrors(({ [field]: _, ...rest }) => rest);
    };
  return (
    <Dialog open onOpenChange={(open) => !open && leave()}>
      <DialogContent {...focus} className="admin-app admin-dialog">
        <DialogTitle>Upload a photo</DialogTitle>
        <DialogDescription>{note}</DialogDescription>
        {failure && <Notice error>{failure}</Notice>}
        <form onSubmit={(event) => void submit(event)} noValidate>
          <fieldset disabled={busy}>
            <Field label="Photo" required hint={photoHint} error={errors.file}>
              {(id, state) => (
                <Input
                  id={id}
                  {...state}
                  type="file"
                  accept={photoTypes}
                  onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    change(setFile, "file")(chosen);
                    setShrunk(false);
                    const checking = chosen && preparePhoto(chosen);
                    ready.current = checking;
                    void checking?.then((photo) => {
                      if (ready.current !== checking) return;
                      if ("problem" in photo) setErrors((old) => ({ ...old, file: photo.problem }));
                      else setShrunk(photo.shrunk);
                    });
                  }}
                />
              )}
            </Field>
            <p role="status" className={shrunk ? "admin-help admin-shrunk" : undefined}>
              {shrunk &&
                "This photo is very large, so a smaller copy will be uploaded. Keep your original."}
            </p>
            <TextField
              label="What does it show?"
              required
              value={alt}
              onChange={change(setAlt, "alt")}
              hint="For people who cannot see it. For example: Members arranging books at a reading day."
              error={errors.alt}
            />
            <TextField
              label="Caption (optional)"
              value={caption}
              maxLength={1000}
              onChange={change(setCaption, "caption")}
              error={errors.caption}
            />
            <label className="admin-check">
              <input
                type="checkbox"
                checked={rights}
                aria-invalid={errors.rights ? true : undefined}
                aria-describedby={errors.rights ? "photo-rights-error" : undefined}
                onChange={(event) => change(setRights, "rights")(event.target.checked)}
              />
              The chapter has permission to publish this photo, including consent from the people in
              it where needed.
            </label>
            {errors.rights && (
              <p className="admin-field-error" id="photo-rights-error">
                {errors.rights}
              </p>
            )}
            <div className="admin-actions">
              <Button type="submit" disabled={busy}>
                {busy ? "Uploading…" : action}
              </Button>
            </div>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
